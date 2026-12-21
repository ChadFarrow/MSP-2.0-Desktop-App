import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const files = new Map<string, string>();
vi.mock('@vercel/blob', () => ({
  list: vi.fn(async ({ prefix }: { prefix: string }) => ({
    blobs: [...files.keys()].filter(p => p.startsWith(prefix)).map(pathname => ({ pathname, url: `https://store.test/${pathname}` }))
  })),
  put: vi.fn(async (path: string, body: string) => { files.set(path, body); }),
  del: vi.fn()
}));

import { put } from '@vercel/blob';
import { addFeedToAccount, generateLinkToken, getAccountFeedIds, indexBlobPath, linkBlobPath, removeFeedFromAccount } from './accountStore';
import { hashToken } from './feedUtils';

describe('generateLinkToken', () => {
  it('produces a URL-safe token of meaningful length', () => {
    const token = generateLinkToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/); // base64url
    expect(token.length).toBeGreaterThanOrEqual(40); // 32 bytes -> ~43 chars
  });

  it('produces a unique token each call', () => {
    const tokens = new Set(Array.from({ length: 100 }, () => generateLinkToken()));
    expect(tokens.size).toBe(100);
  });
});

describe('blob path helpers', () => {
  it('derives the link blob path from the token hash (never the raw token)', () => {
    const token = generateLinkToken();
    const path = linkBlobPath(token);
    expect(path).toBe(`accounts/links/${hashToken(token)}.json`);
    expect(path).not.toContain(token); // raw token never appears in the path
  });

  afterEach(() => { vi.unstubAllEnvs(); });

  it('derives the account index path from the emailHash and the server key', () => {
    const hash = 'deadbeef'.repeat(8);
    vi.stubEnv('MSP_EMAIL_HASH_KEY', 'key-one');
    const path = indexBlobPath(hash);
    expect(path).toMatch(/^accounts\/feeds\/[0-9a-f]{64}\.json$/);
    expect(path).not.toContain(hash);
    expect(indexBlobPath(hash)).toBe(path);
    expect(indexBlobPath('0'.repeat(64))).not.toBe(path);
    vi.stubEnv('MSP_EMAIL_HASH_KEY', 'key-two');
    expect(indexBlobPath(hash)).not.toBe(path);
  });
});

describe('an account\'s feed list', () => {
  const A = 'a'.repeat(64), B = 'b'.repeat(64);
  let readable = true;
  beforeEach(() => {
    files.clear();
    readable = true;
    vi.mocked(put).mockClear();
    vi.stubEnv('MSP_EMAIL_HASH_KEY', 'k'.repeat(32));
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (
      { ok: readable, text: async () => files.get(url.replace('https://store.test/', '')) ?? '' }
    )));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it('is empty for a new account, and keeps each feed once', async () => {
    expect(await getAccountFeedIds(A)).toEqual([]);
    await addFeedToAccount(A, 'one');
    await addFeedToAccount(A, 'two');
    await addFeedToAccount(A, 'one');
    expect(await getAccountFeedIds(A)).toEqual(['one', 'two']);
    expect(await getAccountFeedIds(B)).toEqual([]);
    expect([...files.keys()]).toEqual([indexBlobPath(A)]);
  });

  it('loses only the feed that is removed', async () => {
    await addFeedToAccount(A, 'one');
    await addFeedToAccount(A, 'two');
    await removeFeedFromAccount(A, 'one');
    await removeFeedFromAccount(A, 'not there');
    expect(await getAccountFeedIds(A)).toEqual(['two']);
  });

  it('is not written over when it is there but cannot be read', async () => {
    await addFeedToAccount(A, 'one');
    vi.mocked(put).mockClear();
    readable = false;
    await expect(addFeedToAccount(A, 'two')).rejects.toThrow('could not be read');
    await expect(removeFeedFromAccount(A, 'one')).rejects.toThrow('could not be read');
    await expect(getAccountFeedIds(A)).rejects.toThrow('could not be read');
    expect(put).not.toHaveBeenCalled();
  });
});
