import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseFeedIdentity, readFeedIdentity } from './feedIdentity';

const GUID = '5f3c1c1e-6a3b-4b0e-9a55-1a2b3c4d5e6f';
const feed = (channel: string) =>
  `<?xml version="1.0"?><rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel>${channel}</channel></rss>`;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('parseFeedIdentity', () => {
  it('reads the GUID, title, art and medium', () => {
    expect(parseFeedIdentity(feed(
      `<title>Label &amp; Co</title><podcast:guid> ${GUID} </podcast:guid><podcast:medium>Publisher</podcast:medium>` +
      '<image><url>https://label.example.com/a.jpg</url></image>'
    ))).toEqual({ feedGuid: GUID, title: 'Label & Co', image: 'https://label.example.com/a.jpg', medium: 'publisher' });
  });

  it('takes the itunes art when there is no image, and gives blanks for what is absent', () => {
    expect(parseFeedIdentity(feed('<itunes:image href="https://label.example.com/b.jpg"/>')))
      .toEqual({ feedGuid: '', title: null, image: 'https://label.example.com/b.jpg', medium: '' });
  });

  it('takes the first of two GUIDs, and reads one with attributes', () => {
    expect(parseFeedIdentity(feed(`<podcast:guid x="1">${GUID}</podcast:guid><podcast:guid>other</podcast:guid>`))?.feedGuid)
      .toBe(GUID);
  });

  it('gives null for something that is not an RSS feed', () => {
    expect(parseFeedIdentity('<html><body>hello</body></html>')).toBeNull();
    expect(parseFeedIdentity('<rss><channel></channel></rss>')).toBeNull();
  });
});

describe('readFeedIdentity', () => {
  it('falls back to the MSP proxy when the host has no CORS', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url);
      if (!url.startsWith('/api/')) throw new TypeError('Failed to fetch');
      return new Response(feed(`<podcast:guid>${GUID}</podcast:guid>`));
    }));
    expect(await readFeedIdentity('https://label.example.com/feed.xml'))
      .toMatchObject({ ok: true, identity: { feedGuid: GUID } });
    expect(calls).toEqual([
      'https://label.example.com/feed.xml',
      '/api/proxy-feed?url=https%3A%2F%2Flabel.example.com%2Ffeed.xml'
    ]);
  });

  it('gives the reason in words, without the hint of the Import dialog', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ code: 'not-found', status: 404 }, { status: 404 })));
    expect(await readFeedIdentity('https://label.example.com/feed.xml'))
      .toEqual({ ok: false, reason: 'there is no file at that address (404)' });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ code: 'something-new' }, { status: 502 })));
    expect(await readFeedIdentity('https://label.example.com/feed.xml'))
      .toEqual({ ok: false, reason: 'the feed did not load' });
  });

  it('stops waiting for a host that never answers, and stops the download', async () => {
    vi.useFakeTimers();
    let sent: AbortSignal | null | undefined;
    vi.stubGlobal('fetch', vi.fn((_: string, init?: RequestInit) => { sent = init?.signal; return new Promise(() => {}); }));
    const read = readFeedIdentity('https://label.example.com/feed.xml');
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await read).toEqual({ ok: false, reason: 'its host did not answer in time' });
    expect(sent?.aborted).toBe(true);
  });

  it('stops the download for a dropped address, and does not ask the proxy for it', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      calls.push(url);
      return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError'))));
    }));
    const controller = new AbortController();
    const read = readFeedIdentity('https://label.example.com/feed.xml', controller.signal);
    controller.abort();
    expect((await read).ok).toBe(false);
    expect(calls).toEqual(['https://label.example.com/feed.xml']);
  });
});
