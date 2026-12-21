import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { linkHostedFeed } from './linkHostedFeed';

const GUID = '11111111-2222-4333-8444-555555555555';
const OLD_ID = '91111111-2222-4333-8444-555555555555';
const TOKEN = 't'.repeat(40);
const xml = (guid: string) => `<?xml version="1.0"?><rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel><title>Live Album</title><podcast:guid>${guid}</podcast:guid></channel></rss>`;

let calls: string[] = [];
let asksForIdentity = false;
let feeds: Record<string, { xml: string; isDraft?: boolean }> = {};
beforeEach(() => {
  calls = [];
  feeds = {};
  asksForIdentity = false;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { method?: string; headers?: Record<string, string> } = {}) => {
    calls.push(`${init.method ?? 'GET'} ${url}`);
    const id = url.replace('/api/hosted/', '').replace('.xml', '');
    const answer = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body, text: async () => feeds[id]?.xml ?? '' });
    if (!feeds[id]) return answer(404, { error: 'Feed not found' });
    if (init.method === 'PATCH' && init.headers?.['X-Edit-Token'] !== TOKEN) return answer(403, { error: 'Invalid edit token' });
    if (init.method === 'PATCH' && asksForIdentity) return answer(400, { error: 'Missing or invalid Authorization header' });
    return answer(200, { tokenValid: true, isDraft: feeds[id].isDraft === true });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('linkHostedFeed', () => {
  it('gives the record back and sends no feed content', async () => {
    feeds[GUID] = { xml: xml(GUID) };
    expect(await linkHostedFeed(GUID, TOKEN, GUID)).toEqual({
      feedId: GUID, editToken: TOKEN, createdAt: expect.any(Number), lastUpdated: expect.any(Number)
    });
    expect(calls).toEqual([`PATCH /api/hosted/${GUID}`]);
  });

  it('keeps that the feed is a draft', async () => {
    feeds[GUID] = { xml: xml(GUID), isDraft: true };
    expect((await linkHostedFeed(GUID, TOKEN, GUID)).isDraft).toBe(true);
  });

  it('takes a request for an identity as a right token, with the draft state unknown', async () => {
    asksForIdentity = true;
    feeds[GUID] = { xml: xml(GUID), isDraft: true };
    expect(await linkHostedFeed(GUID, TOKEN, GUID)).toEqual({
      feedId: GUID, editToken: TOKEN, createdAt: expect.any(Number), lastUpdated: expect.any(Number)
    });
    await expect(linkHostedFeed(GUID, 'wrong', GUID)).rejects.toThrow('Invalid edit token');
  });

  it('takes an id with the .xml of the feed URL, and refuses one that is not a feed id', async () => {
    feeds[GUID] = { xml: xml(GUID) };
    expect((await linkHostedFeed(` ${GUID}.xml `, TOKEN, GUID)).feedId).toBe(GUID);
    calls = [];
    await expect(linkHostedFeed('my-album', TOKEN, 'my-album')).rejects.toThrow('This Feed ID is not valid');
    expect(calls).toEqual([]);
  });

  it('refuses a wrong token and an unknown feed', async () => {
    await expect(linkHostedFeed(GUID, TOKEN, GUID)).rejects.toThrow('Feed not found');
    feeds[GUID] = { xml: xml(GUID) };
    await expect(linkHostedFeed(GUID, 'wrong', GUID)).rejects.toThrow('Invalid edit token');
  });

  it('refuses the token of another feed, and names that feed', async () => {
    feeds[OLD_ID] = { xml: xml(OLD_ID) };
    await expect(linkHostedFeed(OLD_ID, TOKEN, GUID)).rejects.toThrow('This token is for another feed, "Live Album". Use Import & Link to open it.');
    expect(calls.some(call => call.startsWith('PUT'))).toBe(false);
  });

  it('links an old feed whose id is not its GUID', async () => {
    feeds[OLD_ID] = { xml: xml(GUID) };
    expect((await linkHostedFeed(OLD_ID, TOKEN, GUID)).feedId).toBe(OLD_ID);
  });
});
