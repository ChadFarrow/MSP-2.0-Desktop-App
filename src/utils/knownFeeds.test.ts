import { describe, expect, it } from 'vitest';
import {
  describeGuidMatch,
  GUID_LIMIT,
  KNOWN_FEEDS_LIMIT,
  KNOWN_TRACKS_LIMIT,
  rememberOpenedFeed,
  rememberReplacedFeed,
  trackGuidMatches,
  type KnownFeed
} from './knownFeeds';
import { generateRssFeed } from './xmlGenerator';
import { parseRssFeed } from './xmlParser';
import { regenerateAlbumGuids } from './regenerateGuids';
import { createEmptyAlbum, createEmptyTrack } from '../types/feed';
import type { Album, Track } from '../types/feed';

const track = (guid: string, fields: Partial<Track> = {}): Track => ({
  ...createEmptyTrack(1), guid, title: `Song ${guid}`, enclosureUrl: 'https://example.com/a.mp3', ...fields
});
const feed = (podcastGuid: string, guids: string[], title = `Feed ${podcastGuid}`): Album => ({
  ...createEmptyAlbum(), podcastGuid, title, tracks: guids.map(guid => track(guid))
});
const matchedGuids = (album: Album, known: KnownFeed[]) => {
  const matches = trackGuidMatches(album, known);
  return album.tracks.filter(t => matches.has(t.id)).map(t => t.guid);
};

describe('the Middle Season case: an EP built from an old single', () => {
  // Trimmed from the two published feeds; the song files and splits don't matter here.
  const SINGLE = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel>
<title>Tal Vez Cínico - Single</title><podcast:guid>b8d2719b-2c1a-4d48-bde8-c6ad33363545</podcast:guid><podcast:medium>music</podcast:medium>
<item><title>Tal Vez Cínico</title><guid isPermaLink="false">f2566e72-1fca-43d0-a9eb-eb876e152573</guid><enclosure url="https://example.com/tal-vez-cinico.mp3" length="5000000" type="audio/mpeg"/></item>
</channel></rss>`;
  const single = parseRssFeed(SINGLE);
  const known = rememberReplacedFeed(rememberOpenedFeed([], single), single);
  const ep: Album = {
    ...single,
    podcastGuid: 'eef093b1-7a4a-4609-8c97-de8550e82abc',
    title: 'EP Reflexiones de Fin de año',
    tracks: [{ ...single.tracks[0], title: 'Y Tú' }, track('8ceb9021-c6b5-478f-ba5d-787269df8e59')]
  };

  it('names the track that kept its GUID, and not the new one', () => {
    const matches = trackGuidMatches(ep, known);
    expect([...matches.keys()]).toEqual([single.tracks[0].id]);
    expect(describeGuidMatch(matches.get(single.tracks[0].id)!, false))
      .toBe('"Tal Vez Cínico" in the feed "Tal Vez Cínico - Single"');
  });

  it('is quiet for the single itself, opened, edited and saved', () => {
    expect(matchedGuids(single, known)).toEqual([]);
    const edited: Album = { ...single, title: 'New title', tracks: [{ ...single.tracks[0], title: 'New song title' }, track('brand-new')] };
    expect(matchedGuids(edited, known)).toEqual([]);
    const reopened = parseRssFeed(generateRssFeed(edited));
    expect(matchedGuids(reopened, rememberOpenedFeed(known, reopened))).toEqual([]);
  });

  it('is quiet for the published EP when it is opened, because those GUIDs are now its own', () => {
    expect(matchedGuids(ep, rememberOpenedFeed(known, ep))).toEqual([]);
  });

  it('is quiet for a template, which gets new GUIDs', () => {
    expect(matchedGuids(regenerateAlbumGuids(single), known)).toEqual([]);
  });
});

describe('trackGuidMatches', () => {
  it('compares feed GUIDs without case or spaces, and track GUIDs exactly', () => {
    const known = rememberOpenedFeed([], feed('ABC', ['one']));
    expect(matchedGuids(feed(' abc ', ['one']), known)).toEqual([]);
    expect(matchedGuids(feed('other', [' one ']), known)).toEqual([' one ']);
    expect(matchedGuids(feed('other', ['ONE']), known)).toEqual([]);
  });

  it('says nothing for a feed with no GUID, a track with no GUID or an old draft without the field', () => {
    const known = rememberOpenedFeed([], feed('a', ['one']));
    expect(matchedGuids(feed('', ['one']), known)).toEqual([]);
    const old = feed('b', ['']);
    delete (old.tracks[0] as Partial<Track>).guid;
    expect(matchedGuids(old, known)).toEqual([]);
    delete (old as Partial<Album>).podcastGuid;
    expect(trackGuidMatches(old, known).size).toBe(0);
  });

  it('an imported feed that had no GUID never matches after it gets its first one', () => {
    const noGuid = feed('', ['one']);
    const known = rememberReplacedFeed(rememberOpenedFeed([], noGuid), noGuid);
    expect(known).toEqual([]);
  });

  it('names the feed that was opened last', () => {
    let known = rememberOpenedFeed([], feed('a', ['one'], 'First'));
    known = rememberOpenedFeed(known, feed('b', ['one'], 'Second'));
    known = rememberOpenedFeed(known, feed('a', ['one'], 'First again'));
    const album = feed('c', ['one']);
    expect(trackGuidMatches(album, known).get(album.tracks[0].id)?.feedTitle).toBe('First again');
  });
});

describe('rememberReplacedFeed', () => {
  it('does not hand a matching GUID to the feed that borrowed it', () => {
    const known = rememberOpenedFeed([], feed('a', ['one']));
    // b borrowed "one" from a and has "two" of its own; then b gets a new feed GUID.
    const after = rememberReplacedFeed(known, feed('b', ['one', 'two']));
    expect(matchedGuids(feed('b', ['one', 'two']), after)).toEqual(['one']);
    expect(matchedGuids(feed('c', ['one', 'two']), after)).toEqual(['one', 'two']);
  });

  it('keeps the GUIDs the feed was opened with, and adds its new ones', () => {
    const known = rememberReplacedFeed(rememberOpenedFeed([], feed('a', ['one'])), feed('a', ['two']));
    expect(matchedGuids(feed('b', ['one', 'two']), known)).toEqual(['one', 'two']);
  });

  it('keeps the names the feed was opened with, not the ones typed over them', () => {
    const known = rememberOpenedFeed([], feed('a', ['one'], 'Old single'));
    const renamed: Album = { ...feed('a', [], 'New EP'), tracks: [track('one', { title: 'New song' })] };
    const album = { ...renamed, podcastGuid: 'b' };
    expect(trackGuidMatches(album, rememberReplacedFeed(known, renamed)).get(album.tracks[0].id))
      .toEqual({ feedTitle: 'Old single', trackTitle: 'Song one' });
  });

  it('leaves out a track with no file', () => {
    const album = { ...feed('a', []), tracks: [track('one', { enclosureUrl: '' })] };
    expect(rememberReplacedFeed([], album)).toEqual([]);
  });
});

describe('the size of the list', () => {
  it('keeps the newest feeds', () => {
    let known: KnownFeed[] = [];
    for (let i = 0; i <= KNOWN_FEEDS_LIMIT; i++) known = rememberOpenedFeed(known, feed(`feed-${i}`, [`guid-${i}`]));
    expect(known).toHaveLength(KNOWN_FEEDS_LIMIT);
    expect(known[0].podcastGuid).toBe('feed-1');
  });

  it('drops old feeds for a huge one, and cuts a feed that is too big alone', () => {
    const guids = Array.from({ length: KNOWN_TRACKS_LIMIT + 5 }, (_, i) => `g${i}`);
    const known = rememberOpenedFeed(rememberOpenedFeed([], feed('small', ['one'])), feed('huge', guids));
    expect(known.map(f => f.podcastGuid)).toEqual(['huge']);
    expect(known[0].tracks).toHaveLength(KNOWN_TRACKS_LIMIT);
  });

  it('leaves out a GUID too long to be real', () => {
    const long = 'x'.repeat(GUID_LIMIT + 1);
    expect(rememberOpenedFeed([], feed(long, ['one']))).toEqual([]);
    expect(rememberReplacedFeed([], feed(long, ['one']))).toEqual([]);
    expect(rememberOpenedFeed([], feed('a', [long, 'one']))[0].tracks.map(t => t.guid)).toEqual(['one']);
  });

  it('cuts long titles', () => {
    const [entry] = rememberOpenedFeed([], { ...feed('a', []), title: 'x'.repeat(500), tracks: [track('one', { title: 'y'.repeat(500) })] });
    expect(entry.title).toHaveLength(80);
    expect(entry.tracks[0].title).toHaveLength(80);
  });
});

describe('describeGuidMatch', () => {
  it('has words for a match with no titles', () => {
    expect(describeGuidMatch({ feedTitle: '', trackTitle: '' }, false)).toBe('a track in another feed');
    expect(describeGuidMatch({ feedTitle: '', trackTitle: '' }, true)).toBe('a video in another feed');
  });
});
