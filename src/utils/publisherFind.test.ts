import { afterEach, describe, expect, it, vi } from 'vitest';
import { findPublisherFeed, isNotInIndex } from './publisherFind';

const FEED_URL = 'https://label.example.com/feed.xml';
const GUID = '5f3c1c1e-6a3b-4b0e-9a55-1a2b3c4d5e6f';
const NOT_FOUND = { status: 400, body: { error: 'Feed url not found.' } };
const feed = (channel: string) => `<rss><channel><title>Label</title>${channel}</channel></rss>`;

/** Answers Podcast Index with `search` and the feed itself with `xml`; gives the addresses asked. */
function serve(search: { status: number; body: unknown }, xml?: string) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url);
    if (url.startsWith('/api/pisearch')) return Response.json(search.body, { status: search.status });
    return xml ? new Response(xml) : Response.json({ code: 'not-found' }, { status: 404 });
  }));
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('findPublisherFeed', () => {
  it('takes the answer of Podcast Index first and does not read the feed', async () => {
    const calls = serve({ status: 200, body: { feeds: [{ podcastGuid: GUID, url: FEED_URL, title: 'Label' }] } });
    expect(await findPublisherFeed(FEED_URL))
      .toEqual({ status: 'found', source: 'index', feed: { feedGuid: GUID, title: 'Label', image: null } });
    expect(calls).toHaveLength(1);
  });

  it.each([
    ['an exact lookup, which answers 400', NOT_FOUND],
    ['a search with no match', { status: 200, body: { feeds: [] } }],
  ])('reads the GUID from the feed after %s', async (_, search) => {
    serve(search, feed(`<podcast:guid>${GUID}</podcast:guid><podcast:medium>publisher</podcast:medium>`));
    expect(await findPublisherFeed(FEED_URL)).toEqual({
      status: 'found', source: 'feed', medium: 'publisher', feed: { feedGuid: GUID, title: 'Label', image: null }
    });
  });

  it('says why the feed gave no GUID', async () => {
    serve(NOT_FOUND);
    expect(await findPublisherFeed(FEED_URL)).toEqual({ status: 'missing', reason: 'there is no file at that address (404)' });
    serve(NOT_FOUND, feed(''));
    expect(await findPublisherFeed(FEED_URL)).toEqual({ status: 'missing', reason: 'the feed does not state one' });
    serve(NOT_FOUND, feed('<podcast:guid>https://label.example.com</podcast:guid>'));
    expect(await findPublisherFeed(FEED_URL))
      .toEqual({ status: 'missing', reason: 'the one in the feed does not have the right form' });
  });

  it('does not say that a feed is missing when Podcast Index gave no answer', async () => {
    const calls = serve({ status: 429, body: { error: 'Too many Podcast Index searches. Try again later.' } });
    expect(await findPublisherFeed(FEED_URL))
      .toEqual({ status: 'error', error: 'Too many Podcast Index searches. Try again later.' });
    expect(calls).toHaveLength(1);
  });

  it('does not read the feed at a URL that was edited meanwhile', async () => {
    const calls = serve(NOT_FOUND, feed(`<podcast:guid>${GUID}</podcast:guid>`));
    const controller = new AbortController();
    const find = findPublisherFeed(FEED_URL, controller.signal);
    controller.abort();
    expect((await find).status).toBe('error');
    expect(calls).toHaveLength(1);
  });
});

describe('isNotInIndex', () => {
  it('knows both answers of Podcast Index, and no other error', () => {
    expect(isNotInIndex('Feed not found in Podcast Index')).toBe(true);
    expect(isNotInIndex('Feed url not found.')).toBe(true);
    expect(isNotInIndex('Failed to lookup feed')).toBe(false);
  });
});
