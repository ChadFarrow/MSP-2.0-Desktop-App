import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// A store in memory that reads as Vercel's does: list() is current at once, and a file
// that was read before serves that copy for up to 60 s after it is overwritten or deleted.
interface File { body: string; uploadedAt: Date }
const files = new Map<string, File>();
const cdn = new Map<string, { body: string; until: number }>();
const broken = new Set<string>();
/** Something that happens right after a file was read. */
const afterRead = new Map<string, () => void>();
const url = (path: string) => `https://store.test/${path}`;
const write = (path: string, body: string) => { files.set(path, { body, uploadedAt: new Date() }); };

vi.mock('@vercel/blob', () => ({
  list: vi.fn(async ({ prefix, cursor }: { prefix: string; cursor?: string }) => {
    const all = [...files].filter(([p]) => p.startsWith(prefix)).map(([pathname, f]) => ({ pathname, url: url(pathname), uploadedAt: f.uploadedAt }));
    const from = Number(cursor ?? 0);
    return { blobs: all.slice(from, from + 3), hasMore: all.length > from + 3, cursor: String(from + 3) };
  }),
  put: vi.fn(async (path: string, body: string, { allowOverwrite }: { allowOverwrite?: boolean }) => {
    if (files.has(path) && !allowOverwrite) throw new Error('This blob already exists');
    write(path, body);
    return { url: url(path) };
  }),
  del: vi.fn(async (target: string) => { files.delete(target.replace('https://store.test/', '')); })
}));

import { put, del } from '@vercel/blob';
import { addFeedToAccount, getAccountFeedIds, indexBlobPath, oldIndexBlobPath, removeFeedFromAccount } from '../_utils/accountStore';
import handler from './account-index';

const A = 'a'.repeat(64), B = 'b'.repeat(64), C = 'c'.repeat(64);
const KEY = 'admin-key';
const seedOld = (hash: string, feedIds: string[]) => write(oldIndexBlobPath(hash), JSON.stringify({ emailHash: hash, feedIds, updatedAt: 1 }));
const idsAt = (path: string) => files.has(path) ? (JSON.parse(files.get(path)!.body) as { feedIds: string[] }).feedIds : null;
const later = (ms = 5 * 60_000) => vi.setSystemTime(Date.now() + ms);
const writes = () => vi.mocked(put).mock.calls.length + vi.mocked(del).mock.calls.length;

async function call(method: string, step?: string, headers: Record<string, string> = { 'x-admin-key': KEY }) {
  const answer = { status: 0, body: {} as Record<string, unknown> };
  const res = {
    setHeader: () => res,
    status: (code: number) => { answer.status = code; return res; },
    json: (body: Record<string, unknown>) => { answer.body = body; return res; }
  };
  await handler({ method, headers, query: {}, body: step ? { step } : {} } as unknown as VercelRequest, res as unknown as VercelResponse);
  return answer;
}
const count = async () => (await call('GET')).body;
const run = async (step: string) => (await call('POST', step)).body;

beforeEach(() => {
  files.clear(); cdn.clear(); broken.clear(); afterRead.clear();
  vi.clearAllMocks();
  vi.stubEnv('MSP_EMAIL_HASH_KEY', 'k'.repeat(32));
  vi.stubEnv('MSP_ADMIN_KEY', KEY);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.stubGlobal('fetch', vi.fn(async (target: string) => {
    const path = String(target).replace('https://store.test/', '');
    const copy = cdn.get(path);
    const body = copy && Date.now() < copy.until ? copy.body : files.get(path)?.body;
    if (broken.has(path) || body === undefined) return { ok: false, status: 500, text: async () => '' };
    cdn.set(path, { body, until: copy && Date.now() < copy.until ? copy.until : Date.now() + 60_000 });
    afterRead.get(path)?.();
    return { ok: true, status: 200, text: async () => body };
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('an account\'s feed list while it can be in two places', () => {
  it('reads the old place, and writes a new entry to the new one with the old entries', async () => {
    seedOld(A, ['one', 'two']);
    expect(await getAccountFeedIds(A)).toEqual(['one', 'two']);
    await addFeedToAccount(A, 'three');
    expect(idsAt(indexBlobPath(A))).toEqual(['one', 'two', 'three']);
    expect(idsAt(oldIndexBlobPath(A))).toEqual(['one', 'two']);
    expect(await getAccountFeedIds(A)).toEqual(['one', 'two', 'three']);
  });

  it('a new account has its list in the new place only', async () => {
    expect(await getAccountFeedIds(B)).toEqual([]);
    await addFeedToAccount(B, 'one');
    expect([...files.keys()]).toEqual([indexBlobPath(B)]);
    expect(await getAccountFeedIds(B)).toEqual(['one']);
  });

  it('shows an entry that older code wrote to the old place later', async () => {
    await addFeedToAccount(A, 'one');
    seedOld(A, ['two']);
    expect((await getAccountFeedIds(A)).sort()).toEqual(['one', 'two']);
  });

  it('removes a feed from both places', async () => {
    seedOld(A, ['one', 'two']);
    await addFeedToAccount(A, 'three');
    later();
    await removeFeedFromAccount(A, 'one');
    later();
    expect(await getAccountFeedIds(A)).toEqual(['two', 'three']);
    expect(idsAt(oldIndexBlobPath(A))).toEqual(['two']);
  });

  it('writes nothing when a list is there but cannot be read', async () => {
    seedOld(A, ['one', 'two']);
    broken.add(oldIndexBlobPath(A));
    await expect(addFeedToAccount(A, 'three')).rejects.toThrow();
    await expect(getAccountFeedIds(A)).rejects.toThrow();
    expect(writes()).toBe(0);
  });
});

describe('/api/admin/account-index', () => {
  it('is for the admin key only', async () => {
    seedOld(A, ['one']);
    later();
    expect((await call('GET', undefined, {})).status).toBe(401);
    expect((await call('POST', 'copy', { 'x-admin-key': 'wrong' })).status).toBe(401);
    expect((await call('POST', 'copy', { authorization: 'Nostr e30=' })).status).toBe(401);
    vi.stubEnv('MSP_ADMIN_KEY', '');
    expect((await call('POST', 'copy', { 'x-admin-key': '' })).status).toBe(401);
    expect(writes()).toBe(0);
  });

  it('does nothing from a preview, which has the same store', async () => {
    seedOld(A, ['one']);
    later();
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect((await call('GET')).status).toBe(403);
    expect((await call('POST', 'copy')).status).toBe(403);
    expect(writes()).toBe(0);
    vi.stubEnv('VERCEL_ENV', 'production');
    expect(await run('copy')).toMatchObject({ changed: 1 });
  });

  it('only counts on a GET, and names no account', async () => {
    seedOld(A, ['one', 'two']); seedOld(B, ['three']); seedOld(C, []);
    await addFeedToAccount(B, 'four');
    later();
    vi.clearAllMocks();
    const answer = await call('GET');
    expect(answer).toEqual({ status: 200, body: { step: 'count', old: 3, new: 1, toCopy: 2, toDelete: 1, toRestore: 1, recent: 0, unreadable: 0 } });
    expect(writes()).toBe(0);
  });

  it('refuses another method and an unknown step', async () => {
    expect((await call('PUT')).status).toBe(405);
    expect((await call('POST')).status).toBe(400);
    expect((await call('POST', 'delete')).status).toBe(400);
  });

  it('copies, then deletes the old files, and no list changes on the way', async () => {
    const lists = { [A]: ['1', '2'], [B]: ['3'], [C]: ['4', '5', '6'], ['d'.repeat(64)]: [] as string[] };
    for (const [hash, ids] of Object.entries(lists)) seedOld(hash, ids);
    const same = async () => { for (const [hash, ids] of Object.entries(lists)) expect(await getAccountFeedIds(hash)).toEqual(ids); };
    later();

    expect(await run('delete-old')).toMatchObject({ changed: 0, failed: 0 });
    await same();
    expect(await run('copy')).toMatchObject({ step: 'copy', changed: 4, failed: 0 });
    await same();
    later();
    expect(await count()).toMatchObject({ old: 4, new: 4, toCopy: 0, toDelete: 4 });
    expect(await run('copy')).toMatchObject({ changed: 0 });
    expect(await run('delete-old')).toMatchObject({ changed: 4, failed: 0 });
    later();
    expect(await count()).toMatchObject({ old: 0, new: 4, toCopy: 0, toDelete: 0, toRestore: 4 });
    await same();
  });

  it('goes back: the old files are complete again, with what came after the move', async () => {
    seedOld(A, ['one']);
    later(); await run('copy');
    later(); await run('delete-old');
    later(); await addFeedToAccount(A, 'two'); await addFeedToAccount(B, 'three');
    later();
    expect(await run('restore-old')).toMatchObject({ changed: 2, failed: 0 });
    expect(idsAt(oldIndexBlobPath(A))).toEqual(['one', 'two']);
    expect(idsAt(oldIndexBlobPath(B))).toEqual(['three']);
    expect(idsAt(indexBlobPath(A))).toEqual(['one', 'two']);
  });

  it('keeps an old file that has an entry the new one lacks, until it is copied', async () => {
    await addFeedToAccount(A, 'one');
    seedOld(A, ['two']);
    later();
    expect(await run('delete-old')).toMatchObject({ toDelete: 0, changed: 0 });
    expect(await run('copy')).toMatchObject({ toCopy: 1, changed: 1 });
    expect(idsAt(indexBlobPath(A))?.sort()).toEqual(['one', 'two']);
  });

  it('leaves an account alone that was written in the last two minutes', async () => {
    seedOld(A, ['one']);
    later();
    await run('copy');
    seedOld(A, ['one', 'two']);
    for (const step of ['copy', 'delete-old', 'restore-old']) {
      expect(await run(step)).toMatchObject({ recent: 1, changed: 0 });
    }
    later();
    expect(await run('delete-old')).toMatchObject({ toCopy: 1, changed: 0 });
    expect(await run('copy')).toMatchObject({ changed: 1 });
  });

  it.each(['copy', 'delete-old', 'restore-old'])('%s leaves an account alone that is saved while the step runs', async step => {
    // copy: the new file lacks an entry; restore-old: the old one does; delete-old: they are equal.
    const lists = { copy: [['1'], ['1', '2']], 'delete-old': [['1'], ['1']], 'restore-old': [['1', '2'], ['1']] }[step]!;
    write(indexBlobPath(A), JSON.stringify({ emailHash: A, feedIds: lists[0] }));
    seedOld(A, lists[1]);
    later();
    const saved = step === 'delete-old' ? oldIndexBlobPath(A) : step === 'copy' ? indexBlobPath(A) : oldIndexBlobPath(A);
    afterRead.set(indexBlobPath(A), () => { afterRead.clear(); write(saved, JSON.stringify({ emailHash: A, feedIds: [...lists[0], 'just saved'] })); });
    vi.mocked(put).mockClear();
    expect(await run(step)).toMatchObject({ changed: 0, failed: 1 });
    expect(writes()).toBe(0);
    expect(idsAt(saved)).toContain('just saved');
    later();
    await run('copy');
    later();
    expect(await getAccountFeedIds(A)).toContain('just saved');
    expect(idsAt(indexBlobPath(A))).toContain('just saved');
  });

  it('leaves a file alone that it cannot read, or whose path is not its own', async () => {
    seedOld(A, ['one']); seedOld(B, ['two']);
    write('accounts/index/other.json', '{"feedIds":["x"]}');
    write('accounts/feeds/' + 'e'.repeat(64) + '.json', JSON.stringify({ emailHash: C, feedIds: ['y'] }));
    broken.add(oldIndexBlobPath(B));
    later();
    expect(await run('copy')).toMatchObject({ unreadable: 3, changed: 1 });
    later();
    expect(await run('delete-old')).toMatchObject({ unreadable: 3, changed: 1 });
    expect(files.has(oldIndexBlobPath(B))).toBe(true);
    expect(files.has('accounts/index/other.json')).toBe(true);
  });

  it('does not touch the sign-in links', async () => {
    write('accounts/links/' + 'f'.repeat(64) + '.json', '{}');
    seedOld(A, ['one']);
    later(); await run('copy');
    later(); await run('delete-old');
    expect(files.has('accounts/links/' + 'f'.repeat(64) + '.json')).toBe(true);
  });
});
