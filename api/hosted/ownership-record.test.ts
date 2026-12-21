import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// An in-memory Blob store with the rules of the real one: put refuses an existing path
// unless allowOverwrite is set.
const store = new Map<string, string>();
const deleted: string[] = [];
let failPut: (path: string) => boolean = () => false;
vi.mock('@vercel/blob', () => ({
  list: vi.fn(async ({ prefix = '' }: { prefix?: string }) => ({
    blobs: [...store.keys()].filter(k => k.startsWith(prefix)).map(pathname => ({ pathname, url: `https://blob.test/${pathname}` })),
    hasMore: false
  })),
  put: vi.fn(async (path: string, body: string, options: { allowOverwrite?: boolean }) => {
    if (failPut(path)) throw new Error('the store is down');
    if (store.has(path) && !options.allowOverwrite) throw new Error('This blob already exists');
    store.set(path, body);
    return { url: `https://blob.test/${path}` };
  }),
  del: vi.fn(async (urls: string | string[]) => {
    for (const url of [urls].flat()) {
      const path = url.replace('https://blob.test/', '');
      deleted.push(path);
      store.delete(path);
    }
  })
}));

// What the store held while Podcast Index was asked: that call can take a minute.
let whileNotifying: Map<string, string> | null = null;
let duringNotice: (() => Promise<unknown>) | null = null;
let failNotify = false;
let foundId: number | undefined;
vi.mock('../_utils/feedUtils.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../_utils/feedUtils.js')>()),
  notifyPodcastIndex: vi.fn(async () => {
    whileNotifying = new Map(store);
    if (failNotify) throw new Error('timed out');
    const act = duringNotice;
    duringNotice = null;
    await act?.();
    return { podcastIndexId: foundId };
  })
}));

import createHandler from './index';
import feedHandler from './[feedId]';
import { hashToken } from '../_utils/feedUtils';
import { emailHash, signSession } from '../_utils/emailAuth';

const FEED = '11111111-2222-4333-8444-555555555555';
const XML_PATH = `feeds/${FEED}.xml`;
const META_PATH = `feeds/${FEED}.meta.json`;
const TOKEN = 't'.repeat(40);
const xml = (title: string) => `<?xml version="1.0"?><rss><channel><title>${title}</title></channel></rss>`;

type Handler = (req: VercelRequest, res: VercelResponse) => unknown;
const call = async (handler: Handler, request: Partial<VercelRequest>) => {
  const out: { status?: number; body?: Record<string, unknown> } = {};
  const res = {
    status(code: number) { out.status = code; return res; },
    json(body: Record<string, unknown>) { out.body = body; return res; },
    send() { return res; }, setHeader() { return res; }, end() { return res; }
  };
  await handler({ headers: {}, query: {}, ...request } as VercelRequest, res as unknown as VercelResponse);
  return out;
};
const create = (headers: Record<string, string> = {}, editToken = TOKEN) =>
  call(createHandler, { method: 'POST', headers, body: { xml: xml('New'), title: 'New', podcastGuid: FEED, editToken } });
const update = (title = 'Second') => {
  // A backup is named after the millisecond it is made in
  vi.setSystemTime(Date.now() + 1000);
  return call(feedHandler, { method: 'PUT', query: { feedId: FEED }, headers: { 'x-edit-token': TOKEN }, body: { xml: xml(title), title } });
};
const link = () => call(feedHandler, {
  method: 'PATCH', query: { feedId: FEED },
  headers: { 'x-edit-token': TOKEN, 'x-email-session': `Bearer ${signSession(emailHash('artist@example.com'))}` }
});
const remove = () => {
  vi.setSystemTime(Date.now() + 1000);
  return call(feedHandler, { method: 'DELETE', query: { feedId: FEED }, headers: { 'x-edit-token': TOKEN } });
};
const meta = (from: Map<string, string> = store) => JSON.parse(from.get(META_PATH) ?? 'null');

const hosted = (extra: Record<string, unknown> = {}) => {
  store.set(XML_PATH, xml('First'));
  store.set(META_PATH, JSON.stringify({ editTokenHash: hashToken(TOKEN), createdAt: '1', title: 'First', ownerEmailHash: 'owner', ...extra }));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  store.clear();
  deleted.length = 0;
  failPut = () => false;
  failNotify = false;
  whileNotifying = null;
  duringNotice = null;
  foundId = 7;
  vi.stubEnv('MSP_EMAIL_HASH_KEY', 'k'.repeat(32));
  vi.stubEnv('MSP_SESSION_SECRET', 's'.repeat(32));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const body = store.get(String(url).replace('https://blob.test/', '').split('?')[0]);
    return { ok: body !== undefined, status: body === undefined ? 404 : 200, text: async () => body ?? '', json: async () => JSON.parse(body ?? 'null') };
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('updating a hosted feed', () => {
  it('never deletes the feed or its ownership record', async () => {
    hosted();
    expect((await update()).status).toBe(200);
    expect(deleted.filter(path => path === XML_PATH || path === META_PATH)).toEqual([]);
    expect(store.get(XML_PATH)).toContain('Second');
    expect(meta()).toMatchObject({ title: 'Second', ownerEmailHash: 'owner' });
  });

  it('has the new feed and its owner stored while Podcast Index is asked', async () => {
    hosted();
    await update();
    expect(whileNotifying!.get(XML_PATH)).toContain('Second');
    expect(meta(whileNotifying!)).toMatchObject({ title: 'Second', ownerEmailHash: 'owner', editTokenHash: hashToken(TOKEN) });
  });

  it('keeps the owner when the notice fails, so the next save works', async () => {
    hosted();
    failNotify = true;
    await update();
    failNotify = false;
    expect((await update('Third')).status).toBe(200);
    expect(store.get(XML_PATH)).toContain('Third');
  });

  it('keeps the old record when the store refuses the new one', async () => {
    hosted();
    failPut = path => path === META_PATH;
    expect((await update()).status).toBe(500);
    expect(meta()).toMatchObject({ title: 'First', ownerEmailHash: 'owner' });
  });

  it('keeps the Podcast Index id it had, and gives a new one to the caller', async () => {
    hosted({ podcastIndexId: 5 });
    foundId = undefined;
    expect((await update()).body).toMatchObject({ success: true, podcastIndexId: 5 });
    expect(meta().podcastIndexId).toBe(5);
    foundId = 9;
    expect((await update()).body).toMatchObject({ success: true, podcastIndexId: 9 });
  });

  it('links an account without deleting the record', async () => {
    hosted({ ownerEmailHash: undefined });
    expect((await link()).status).toBe(200);
    expect(meta().ownerEmailHash).toBe(emailHash('artist@example.com'));
    expect(deleted).toEqual([]);
  });
});

describe('checking an edit token', () => {
  const check = (token: string) => call(feedHandler, { method: 'PATCH', query: { feedId: FEED }, headers: { 'x-edit-token': token } });

  it('says that the token is right, and writes nothing', async () => {
    hosted({ isDraft: true });
    const before = new Map(store);
    expect(await check(TOKEN)).toEqual({ status: 200, body: { tokenValid: true, isDraft: true } });
    expect(store).toEqual(before);
  });

  it('refuses a wrong token and an unknown feed', async () => {
    expect((await check(TOKEN)).status).toBe(404);
    hosted();
    expect((await check('x'.repeat(40))).status).toBe(403);
  });
});

describe('creating a hosted feed', () => {
  it('stores the ownership record before Podcast Index is asked', async () => {
    const session = signSession(emailHash('artist@example.com'));
    expect((await create({ 'x-email-session': `Bearer ${session}` })).status).toBe(201);
    expect(meta(whileNotifying!)).toMatchObject({ editTokenHash: hashToken(TOKEN), ownerEmailHash: emailHash('artist@example.com') });
  });

  it('gives the Podcast Index id to the caller', async () => {
    expect((await create()).body).toMatchObject({ podcastIndexId: 7 });
  });

  it('leaves nothing behind when the record cannot be stored, so the next try works', async () => {
    failPut = path => path === META_PATH;
    expect((await create()).status).toBe(500);
    expect([...store.keys()]).toEqual([]);
    failPut = () => false;
    expect((await create()).status).toBe(201);
  });

  it('refuses an email session that has ended, and saves nothing', async () => {
    const ended = signSession(emailHash('artist@example.com'), { ttlMs: -1000 });
    const result = await create({ 'x-email-session': `Bearer ${ended}` });
    expect(result).toEqual({ status: 401, body: { error: 'Your email sign-in has ended. Sign in again, then save.' } });
    expect(store.size).toBe(0);
  });

  it('refuses a Nostr sign-in that is not valid, and saves nothing', async () => {
    const result = await create({ authorization: 'Nostr bm90IGFuIGV2ZW50' });
    expect(result.status).toBe(401);
    expect(store.size).toBe(0);
  });

  it('still creates a feed for a person with no account', async () => {
    expect((await create()).status).toBe(201);
    expect(meta().ownerEmailHash).toBeUndefined();
  });
});

// The notice can take over a minute, and other requests go on meanwhile.
describe('what happens to a feed while its save waits for Podcast Index', () => {
  const saves = { create: () => create(), update: () => { hosted({ ownerEmailHash: undefined }); return update(); } };

  for (const [name, save] of Object.entries(saves)) {
    it(`keeps an account that is linked during the ${name}`, async () => {
      duringNotice = async () => expect((await link()).status).toBe(200);
      await save();
      expect(meta().ownerEmailHash).toBe(emailHash('artist@example.com'));
    });

    it(`leaves nothing of a feed that is deleted during the ${name}`, async () => {
      duringNotice = async () => expect((await remove()).status).toBe(200);
      await save();
      expect(store.has(XML_PATH)).toBe(false);
      expect(store.has(META_PATH)).toBe(false);
    });

    it(`leaves a new feed to its new owner when the old one is deleted during the ${name}`, async () => {
      const newToken = 'n'.repeat(40);
      duringNotice = async () => {
        await remove();
        expect((await create({}, newToken)).status).toBe(201);
      };
      await save();
      expect(meta().editTokenHash).toBe(hashToken(newToken));
    });
  }
});
