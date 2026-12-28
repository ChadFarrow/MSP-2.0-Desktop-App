import { describe, expect, it } from 'vitest';
import exampleFeedSource from '../../api/example-feed.ts?raw';
import {
  createEmptyAlbum,
  createEmptyPublisherFeed,
  createEmptyVideoAlbum,
  DEFAULT_SUGGESTED_AMOUNT,
  LEGACY_SUGGESTED_AMOUNT,
} from '../types/feed';
import type { NostrMusicTrackInfo } from '../types/nostr';
import { convertNostrMusicToAlbum } from './nostrMusicConverter';
import { generatePublisherRssFeed, generateRssFeed } from './xmlGenerator';
import { parsePublisherRssFeed, parseRssFeed } from './xmlParser';

const payee = (address: string) => `<podcast:valueRecipient name="${address}" address="${address}" split="100" type="lnaddress" />`;
const block = (address: string, suggested?: string) =>
  `<podcast:value type="lightning" method="lnaddress"${suggested === undefined ? '' : ` suggested="${suggested}"`}>${payee(address)}</podcast:value>`;

const albumXml = (channel: string, item = '') => `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:podcast="https://podcastindex.org/namespace/1.0" version="2.0">
<channel>
  <title>Old feed</title>
  <podcast:medium>music</podcast:medium>
  ${channel}
  <item><title>One</title><guid>guid-1</guid><enclosure url="https://example.com/1.mp3" length="5000000" type="audio/mpeg" />${item}</item>
</channel>
</rss>`;

const publisherXml = (channel: string) => `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:podcast="https://podcastindex.org/namespace/1.0" version="2.0">
<channel><title>Old label</title><podcast:medium>publisher</podcast:medium>${channel}</channel>
</rss>`;

/** Every `suggested` in the XML, in order; null for a value block without one. */
const written = (xml: string) =>
  [...xml.matchAll(/<podcast:value [^>]*>/g)].map(([tag]) => /suggested="([^"]*)"/.exec(tag)?.[1] ?? null);

const saveAlbum = (xml: string) => generateRssFeed(parseRssFeed(xml));

describe('the suggested payment that MSP writes', () => {
  it('is 1 sat in bitcoin, in digits and not as 1e-8', () => {
    expect(DEFAULT_SUGGESTED_AMOUNT).toBe('0.00000001');
    expect(Math.round(Number(DEFAULT_SUGGESTED_AMOUNT) * 1e8)).toBe(1);
  });

  it('is on every kind of new feed', () => {
    const recipients = [{ name: 'A', address: 'a@example.com', split: 100, type: 'lnaddress' as const }];
    const album = createEmptyAlbum();
    const video = createEmptyVideoAlbum();
    const publisher = createEmptyPublisherFeed();
    for (const feed of [album, video, publisher]) feed.value.recipients = recipients;

    expect(written(generateRssFeed(album))).toEqual(['0.00000001', '0.00000001']);
    expect(written(generateRssFeed(video))).toEqual(['0.00000001', '0.00000001']);
    expect(written(generatePublisherRssFeed(publisher))).toEqual(['0.00000001']);
  });

  it('is on the payees that an artist adds to a feed that had no value block', () => {
    const album = parseRssFeed(albumXml(''));
    expect(written(generateRssFeed(album))).toEqual([]);
    album.value.recipients = [{ name: 'A', address: 'a@example.com', split: 100, type: 'lnaddress' }];
    expect(written(generateRssFeed(album))).toEqual(['0.00000001', '0.00000001']);
  });

  it('is on an album loaded from Nostr', async () => {
    const track: NostrMusicTrackInfo = {
      id: 'evt1', dTag: 'track-1', title: 'One', artist: 'A', album: 'B', trackNumber: 1,
      url: 'https://example.com/1.mp3', genres: [], content: {}, createdAt: 1700000000,
      zapSplits: [{ pubkey: 'a@example.com', relay: '', splitPercentage: 100 }],
    };
    const album = await convertNostrMusicToAlbum({ albumName: 'B', artist: 'A', tracks: [track] }, false);
    expect(album.value.suggested).toBe(DEFAULT_SUGGESTED_AMOUNT);
  });

  // api/ cannot import from src/, so /api/example-feed holds its own copy.
  it('is what the example feed shows', () => {
    const amounts = [...exampleFeedSource.matchAll(/suggested="([^"]*)"/g)].map(m => m[1]);
    expect(amounts).toEqual(Array(4).fill(DEFAULT_SUGGESTED_AMOUNT));
  });
});

describe('the suggested payment of a feed that MSP opens and saves', () => {
  it("replaces MSP's own old default, on the album, a track and a publisher feed", () => {
    const album = albumXml(block('a@example.com', LEGACY_SUGGESTED_AMOUNT), block('b@example.com', LEGACY_SUGGESTED_AMOUNT));
    expect(written(saveAlbum(album))).toEqual(['0.00000001', '0.00000001']);

    const publisher = parsePublisherRssFeed(publisherXml(block('a@example.com', LEGACY_SUGGESTED_AMOUNT)));
    expect(written(generatePublisherRssFeed(publisher))).toEqual(['0.00000001']);
  });

  it('changes nothing else in the feed', () => {
    const old = parseRssFeed(albumXml(block('a@example.com', LEGACY_SUGGESTED_AMOUNT), block('b@example.com', LEGACY_SUGGESTED_AMOUNT)));
    const now = structuredClone(old);
    now.value.suggested = DEFAULT_SUGGESTED_AMOUNT;
    now.tracks[0].value!.suggested = DEFAULT_SUGGESTED_AMOUNT;
    expect(generateRssFeed(old)).toBe(generateRssFeed(now));
  });

  // Somebody chose these: 5 sats, 0, another spelling, more digits.
  it.each(['0.00000005000', '5000.00000000000', '0', '0.0000333330', '0.00003333', '0.000033334', '1e-8'])(
    'keeps %s as it stands',
    (suggested) => {
      expect(written(saveAlbum(albumXml(block('a@example.com', suggested), block('b@example.com', suggested)))))
        .toEqual([suggested, suggested]);
    },
  );

  it('adds none to a value block that states none', () => {
    expect(written(saveAlbum(albumXml(block('a@example.com'), block('b@example.com'))))).toEqual([null, null]);
  });
});
