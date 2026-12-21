import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// An in-memory Blob store that pages at 1,000, as the real list() does.
const store = new Map<string, string>();
vi.mock('@vercel/blob', () => ({
  list: vi.fn(async ({ prefix = '', cursor }: { prefix?: string; cursor?: string }) => {
    const all = [...store.keys()].filter(k => k.startsWith(prefix)).sort();
    const start = Number(cursor ?? 0);
    const hasMore = start + 1000 < all.length;
    return {
      blobs: all.slice(start, start + 1000).map(pathname => ({ pathname, url: `https://blob.test/${pathname}` })),
      hasMore,
      cursor: hasMore ? String(start + 1000) : undefined
    };
  }),
  put: vi.fn(async () => ({ url: '' })),
  del: vi.fn()
}));
const lookedUp: string[] = [];
vi.mock('../_utils/feedUtils.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../_utils/feedUtils.js')>()),
  lookupPodcastIndexId: vi.fn(async (id: string) => { lookedUp.push(id); return null; })
}));
let user: string | undefined;
vi.mock('../_utils/adminAuth.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../_utils/adminAuth.js')>()),
  parseAuthHeader: vi.fn(async () => ({ valid: false })),
  parseFeedAuthHeader: vi.fn(async () => (user ? { valid: true, pubkey: user } : { valid: false }))
}));

import handler from './index';

const id = (i: number) => `${String(i).padStart(8, '0')}-2222-4333-8444-555555555555`;
const read: string[] = [];

const listFeeds = async (headers: Record<string, string> = {}) => {
  const out: { status?: number; body?: { count: number; feeds: { feedId: string; author?: string }[] } } = {};
  const res = {
    status(code: number) { out.status = code; return res; },
    json(body: typeof out.body) { out.body = body; return res; },
    setHeader() { return res; }, end() { return res; }
  };
  await handler({ method: 'GET', headers, query: {} } as unknown as VercelRequest, res as unknown as VercelResponse);
  return out;
};

beforeEach(() => {
  store.clear();
  read.length = 0;
  lookedUp.length = 0;
  user = undefined;
  vi.stubEnv('MSP_ADMIN_KEY', 'admin-key');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const path = url.replace('https://blob.test/', '');
    read.push(path);
    const body = store.get(path) ?? '';
    return { ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) };
  }));
  // 100 feeds with 10 backups each: 1,200 files, two pages
  for (let i = 0; i < 100; i++) {
    store.set(`feeds/${id(i)}.xml`, `<rss><channel><itunes:author>Artist ${i}</itunes:author></channel></rss>`);
    store.set(`feeds/${id(i)}.meta.json`, JSON.stringify({ title: `Feed ${i}`, ownerPubkey: `owner-${i % 50}` }));
    for (let b = 0; b < 10; b++) store.set(`feeds/${id(i)}.backup.2026-0${b}.xml`, 'x');
  }
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('GET /api/hosted with more than 1,000 files', () => {
  it('lists every feed for an admin', async () => {
    const { status, body } = await listFeeds({ 'x-admin-key': 'admin-key' });
    expect(status).toBe(200);
    expect(body!.count).toBe(100);
    expect(body!.feeds.map(f => f.feedId).sort()).toEqual(Array.from({ length: 100 }, (_, i) => id(i)));
  });

  it('lists all of a user\'s feeds, and opens nobody else\'s', async () => {
    user = 'owner-49';
    const { body } = await listFeeds({ authorization: 'Nostr x' });
    expect(body!.feeds.map(f => [f.feedId, f.author])).toEqual([[id(49), 'Artist 49'], [id(99), 'Artist 99']]);
    expect(read.filter(path => path.endsWith('.xml'))).toEqual([`feeds/${id(49)}.xml`, `feeds/${id(99)}.xml`]);
    expect(lookedUp).toEqual([id(49), id(99)]);
  });

  it('skips a feed whose meta file cannot be read', async () => {
    user = 'owner-49';
    store.set(`feeds/${id(3)}.meta.json`, 'not json');
    expect((await listFeeds({ authorization: 'Nostr x' })).body!.count).toBe(2);
  });
});
