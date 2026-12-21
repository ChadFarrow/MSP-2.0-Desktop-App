import { describe, it, expect, vi, afterEach } from 'vitest';

// feedStore builds its initial state at import time from localStorage. There's no vitest
// config, so tests run in `node` where that global doesn't exist — stub it before the import
// (vi.hoisted runs first) to keep the suite output clean.
vi.hoisted(() => {
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => { store.clear(); },
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() { return store.size; }
  } as Storage;
});

import { feedReducer, emptyFeedCheck } from './feedStore';
import type { FeedState } from './feedStore';
import { createEmptyAlbum, createEmptyPublisherFeed, createEmptyRemoteItem, createEmptyTrack } from '../types/feed';
import type { Album, AlternateEnclosure, RemoteItem } from '../types/feed';
import type { FeedIssue } from '../utils/feedChecks';
import { LINK_CHECK_LIMIT } from '../utils/linkCheck';
import { trackGuidMatches } from '../utils/knownFeeds';
import { freshTrackGuids } from '../utils/regenerateGuids';
import { trackOrderIssue } from '../utils/trackOrder';

const ALBUM_PUB_DATE = 'Sat, 01 Feb 2025 00:00:00 GMT';

const makeState = (album: Album): FeedState => ({
  feedType: 'album',
  album,
  videoFeed: null,
  publisherFeed: null,
  isDirty: false,
  publisherFeedInstance: 0,
  feedCheck: emptyFeedCheck(),
  knownFeeds: []
});

const albumWith = (pubDates: string[]): Album => {
  const album = createEmptyAlbum();
  album.pubDate = ALBUM_PUB_DATE;
  album.tracks = pubDates.map((pubDate, i) => ({
    ...createEmptyTrack(i + 1),
    title: `Track ${i + 1}`,
    pubDate
  }));
  return album;
};

// A video feed in the album slot (Load from Nostr does this): the order rules go by medium.
const videoWith = (pubDates: string[]): Album => ({ ...albumWith(pubDates), medium: 'video' });

const trackDates = (state: FeedState): string[] => state.album.tracks.map(t => t.pubDate);
const trackTimes = (state: FeedState): number[] => state.album.tracks.map(t => Date.parse(t.pubDate));
const descends = (times: number[]) => times.every((t, i) => i === 0 || t < times[i - 1]);

describe('feedReducer track dates on a music album', () => {
  // Chad, 2026-12-20: apps order an album by <podcast:season> and <podcast:episode>, so a
  // music track's pubDate is its real release date.
  afterEach(() => { vi.useRealTimers(); });

  it('gives an added track the current time', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T17:41:06Z'));
    const state = feedReducer(
      makeState(albumWith(['Thu, 21 May 2026 09:01:06 GMT', 'Wed, 11 Feb 2026 05:56:00 GMT'])),
      { type: 'ADD_TRACK', payload: createEmptyTrack(3) }
    );
    expect(trackDates(state)).toEqual([
      'Thu, 21 May 2026 09:01:06 GMT', 'Wed, 11 Feb 2026 05:56:00 GMT', 'Sun, 20 Dec 2026 17:41:06 GMT'
    ]);
    expect(trackOrderIssue(state.album.tracks, state.album.medium)).toBeNull();
  });

  it('keeps every date on a reorder', () => {
    const album = albumWith([
      'Sat, 01 Feb 2025 00:00:00 GMT',
      'Sat, 01 Mar 2025 00:00:00 GMT',
      'Sat, 01 Apr 2025 00:00:00 GMT'
    ]);
    const state = feedReducer(makeState(album), { type: 'REORDER_TRACKS', payload: { fromIndex: 2, toIndex: 0 } });
    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 3', 'Track 1', 'Track 2']);
    expect(trackDates(state)).toEqual([
      'Sat, 01 Apr 2025 00:00:00 GMT', 'Sat, 01 Feb 2025 00:00:00 GMT', 'Sat, 01 Mar 2025 00:00:00 GMT'
    ]);
    expect(state.album.tracks.map(t => t.episode)).toEqual([1, 2, 3]);
  });

  it('sorts tracks whose numbers do not match the list, and leaves the dates alone', () => {
    const album = albumWith([ALBUM_PUB_DATE, ALBUM_PUB_DATE, ALBUM_PUB_DATE]);
    album.tracks.forEach((track, i) => { track.episode = [1, 3, 2][i]; });
    expect(trackOrderIssue(album.tracks, album.medium)).toBe('numbers');

    const state = feedReducer(makeState(album), { type: 'FIX_TRACK_ORDER' });
    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 1', 'Track 3', 'Track 2']);
    expect(state.album.tracks.map(t => t.episode)).toEqual([1, 2, 3]);
    expect(trackDates(state)).toEqual([ALBUM_PUB_DATE, ALBUM_PUB_DATE, ALBUM_PUB_DATE]);
    expect(state.isDirty).toBe(true);
  });

  it('flips a reversed import and keeps each track with its own date', () => {
    const album = albumWith([
      'Mon, 20 Jan 2025 00:00:00 GMT',
      'Mon, 13 Jan 2025 00:00:00 GMT',
      'Mon, 06 Jan 2025 00:00:00 GMT'
    ]);
    album.tracks.forEach((track, i) => { track.episode = album.tracks.length - i; });

    const state = feedReducer(makeState(album), { type: 'FIX_TRACK_ORDER' });
    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 3', 'Track 2', 'Track 1']);
    expect(state.album.tracks.map(t => t.episode)).toEqual([1, 2, 3]);
    expect(trackDates(state)).toEqual([
      'Mon, 06 Jan 2025 00:00:00 GMT', 'Mon, 13 Jan 2025 00:00:00 GMT', 'Mon, 20 Jan 2025 00:00:00 GMT'
    ]);
  });
});

describe('feedReducer singles of a music album (tracks 2, 4 and 6 on different days)', () => {
  // Chad, 2026-12-20: "you might release track two, track four, track six ... those dates
  // would all be different if you release them over time". The artist sets each number.
  afterEach(() => { vi.useRealTimers(); });

  const release = (state: FeedState, day: string, number: number): FeedState => {
    vi.setSystemTime(new Date(day));
    const added = feedReducer(state, { type: 'ADD_TRACK', payload: { ...createEmptyTrack(1), title: `Track ${number}` } });
    return feedReducer(added, {
      type: 'SET_TRACK_NUMBER',
      payload: { index: added.album.tracks.length - 1, episode: number }
    });
  };

  it('gives each single its own date and keeps the order by track number', () => {
    vi.useFakeTimers();
    let state = makeState(albumWith([]));
    state = release(state, '2026-10-01T12:00:00Z', 4);
    state = release(state, '2026-11-01T12:00:00Z', 2);
    state = release(state, '2026-12-01T12:00:00Z', 6);

    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 2', 'Track 4', 'Track 6']);
    expect(state.album.tracks.map(t => t.episode)).toEqual([2, 4, 6]);
    expect(trackDates(state)).toEqual([
      'Sun, 01 Nov 2026 12:00:00 GMT', 'Thu, 01 Oct 2026 12:00:00 GMT', 'Tue, 01 Dec 2026 12:00:00 GMT'
    ]);
    expect(trackOrderIssue(state.album.tracks, state.album.medium)).toBeNull();
  });

  it('proposes the next free number for a new track', () => {
    vi.useFakeTimers();
    let state = makeState(albumWith([]));
    state = release(state, '2026-10-01T12:00:00Z', 2);
    state = release(state, '2026-11-01T12:00:00Z', 6);
    state = feedReducer(state, { type: 'ADD_TRACK', payload: createEmptyTrack(3) });
    expect(state.album.tracks[2].trackNumber).toBe(7);
    expect(state.album.tracks[2].episode).toBeUndefined();
    expect(trackOrderIssue(state.album.tracks, state.album.medium)).toBeNull();
  });

  it('keeps 2, 4 and 6 through a reorder and the fix button', () => {
    const album = albumWith([ALBUM_PUB_DATE, ALBUM_PUB_DATE, ALBUM_PUB_DATE]);
    album.tracks.forEach((track, i) => { track.episode = [2, 4, 6][i]; track.trackNumber = [2, 4, 6][i]; });
    const reordered = feedReducer(makeState(album), { type: 'REORDER_TRACKS', payload: { fromIndex: 2, toIndex: 0 } });
    expect(reordered.album.tracks.map(t => t.title)).toEqual(['Track 3', 'Track 1', 'Track 2']);
    expect(reordered.album.tracks.map(t => t.episode)).toEqual([2, 4, 6]);

    const fixed = feedReducer(makeState(album), { type: 'FIX_TRACK_ORDER' });
    expect(fixed.album.tracks.map(t => t.episode)).toEqual([2, 4, 6]);
  });

  it('sorts a track whose number is typed below the others, and parts a tie only on the fix', () => {
    const album = albumWith([ALBUM_PUB_DATE, ALBUM_PUB_DATE, ALBUM_PUB_DATE]);
    album.tracks.forEach((track, i) => { track.episode = [2, 4, 7][i]; });
    const moved = feedReducer(makeState(album), { type: 'SET_TRACK_NUMBER', payload: { index: 2, episode: 3 } });
    expect(moved.album.tracks.map(t => t.episode)).toEqual([2, 3, 4]);
    expect(moved.album.tracks.map(t => t.title)).toEqual(['Track 1', 'Track 3', 'Track 2']);

    const tie = feedReducer(makeState(album), { type: 'SET_TRACK_NUMBER', payload: { index: 2, episode: 4 } });
    expect(tie.album.tracks.map(t => t.episode)).toEqual([2, 4, 4]);
    expect(trackOrderIssue(tie.album.tracks, tie.album.medium)).toBe('numbers');
    const fixed = feedReducer(tie, { type: 'FIX_TRACK_ORDER' });
    expect(fixed.album.tracks.map(t => t.episode)).toEqual([2, 4, 5]);
  });

  it('leaves the list alone while the field is empty', () => {
    const album = albumWith([ALBUM_PUB_DATE, ALBUM_PUB_DATE]);
    const state = feedReducer(makeState(album), { type: 'SET_TRACK_NUMBER', payload: { index: 0, episode: undefined } });
    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 1', 'Track 2']);
    expect(state.album.tracks[0].episode).toBeUndefined();
  });
});

describe('feedReducer REMOVE_TRACK on a music feed', () => {
  // The number written as <podcast:episode>, and the one on the row's badge.
  const numbers = (state: FeedState) => state.album.tracks.map(t => [t.episode ?? t.trackNumber, t.trackNumber]);

  it('keeps the numbers of an album of singles, also of a new track the user has not numbered', () => {
    const album = albumWith(['', '', '']);
    album.tracks = album.tracks.map((t, i) => ({ ...t, trackNumber: (i + 1) * 2, episode: (i + 1) * 2 }));
    const added = feedReducer(makeState(album), { type: 'ADD_TRACK' });
    expect(numbers(added)).toEqual([[2, 2], [4, 4], [6, 6], [7, 7]]);

    const removed = feedReducer(added, { type: 'REMOVE_TRACK', payload: 0 });
    expect(numbers(removed)).toEqual([[4, 4], [6, 6], [7, 7]]);
    expect(trackOrderIssue(removed.album.tracks, 'music')).toBeNull();
  });

  it('closes the gap when no track has a number of its own', () => {
    const album = albumWith(['', '', '']);
    album.tracks = album.tracks.map((t, i) => ({ ...t, trackNumber: i + 1, episode: undefined }));
    expect(numbers(feedReducer(makeState(album), { type: 'REMOVE_TRACK', payload: 1 }))).toEqual([[1, 1], [2, 2]]);
  });
});

describe('feedReducer REMOVE_TRACK on a video feed', () => {
  it('numbers the videos by position, as before', () => {
    const album = videoWith(['', '', '']);
    album.tracks = album.tracks.map((t, i) => ({ ...t, trackNumber: (i + 1) * 2, episode: (i + 1) * 2 }));
    const state = feedReducer(makeState(album), { type: 'REMOVE_TRACK', payload: 0 });
    expect(state.album.tracks.map(t => [t.trackNumber, t.episode])).toEqual([[1, 4], [2, 6]]);
  });
});

describe('feedReducer SET_TRACK_NUMBER on a video feed', () => {
  it('moves the video to that position and lines the dates up, as before', () => {
    const state = feedReducer(
      makeState(videoWith([
        'Sat, 01 Feb 2025 00:02:00 GMT',
        'Sat, 01 Feb 2025 00:01:00 GMT',
        'Sat, 01 Feb 2025 00:00:00 GMT'
      ])),
      { type: 'SET_TRACK_NUMBER', payload: { index: 2, episode: 1 } }
    );
    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 3', 'Track 1', 'Track 2']);
    expect(state.album.tracks.map(t => t.episode)).toEqual([1, 2, 3]);
    expect(descends(trackTimes(state))).toBe(true);
  });
});

describe('feedReducer ADD_TRACK on a video feed', () => {
  it('overrides the payload pubDate so added tracks descend', () => {
    // Editor.tsx dispatches a fully-built createEmptyTrack payload, whose pubDate is "now" —
    // the exact thing that made albums come out backwards. The reducer must win.
    let state = makeState(videoWith([]));
    for (let i = 0; i < 4; i++) {
      state = feedReducer(state, { type: 'ADD_TRACK', payload: createEmptyTrack(i + 1) });
    }
    expect(state.album.tracks).toHaveLength(4);
    expect(descends(trackTimes(state))).toBe(true);
  });

  it('starts the first track at the album pubDate', () => {
    const state = feedReducer(makeState(videoWith([])), {
      type: 'ADD_TRACK',
      payload: createEmptyTrack(1)
    });
    expect(state.album.tracks[0].pubDate).toBe(ALBUM_PUB_DATE);
  });

  it('appends below the existing tracks even when they carry real dates', () => {
    const state = feedReducer(makeState(videoWith(['Mon, 20 Jan 2025 00:00:00 GMT'])), {
      type: 'ADD_TRACK',
      payload: createEmptyTrack(2)
    });
    expect(descends(trackTimes(state))).toBe(true);
  });
});

describe('feedReducer REORDER_TRACKS on a video feed', () => {
  it('moves the dates with the tracks', () => {
    const state = feedReducer(
      makeState(videoWith([
        'Sat, 01 Feb 2025 00:02:00 GMT',
        'Sat, 01 Feb 2025 00:01:00 GMT',
        'Sat, 01 Feb 2025 00:00:00 GMT'
      ])),
      { type: 'REORDER_TRACKS', payload: { fromIndex: 2, toIndex: 0 } }
    );
    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 3', 'Track 1', 'Track 2']);
    expect(descends(trackTimes(state))).toBe(true);
  });

  it('still renumbers trackNumber and episode', () => {
    const state = feedReducer(
      makeState(videoWith([
        'Sat, 01 Feb 2025 00:02:00 GMT',
        'Sat, 01 Feb 2025 00:01:00 GMT',
        'Sat, 01 Feb 2025 00:00:00 GMT'
      ])),
      { type: 'REORDER_TRACKS', payload: { fromIndex: 2, toIndex: 0 } }
    );
    expect(state.album.tracks.map(t => t.trackNumber)).toEqual([1, 2, 3]);
    expect(state.album.tracks.map(t => t.episode)).toEqual([1, 2, 3]);
  });
});

describe('feedReducer FIX_TRACK_ORDER on a video feed', () => {
  it('repairs an album whose tracks carry ascending creation timestamps', () => {
    // Exactly what issue #94 reported: built in MSP before this fix.
    const state = feedReducer(
      makeState(videoWith([
        'Sat, 01 Feb 2025 00:00:00 GMT',
        'Sat, 01 Feb 2025 00:01:00 GMT',
        'Sat, 01 Feb 2025 00:02:00 GMT'
      ])),
      { type: 'FIX_TRACK_ORDER' }
    );
    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 1', 'Track 2', 'Track 3']);
    expect(trackDates(state)).toEqual([
      'Sat, 01 Feb 2025 00:02:00 GMT',
      'Sat, 01 Feb 2025 00:01:00 GMT',
      'Sat, 01 Feb 2025 00:00:00 GMT'
    ]);
  });

  it('flips an imported newest-first feed and then fixes its dates', () => {
    const album = videoWith([
      'Mon, 20 Jan 2025 00:00:00 GMT',
      'Mon, 13 Jan 2025 00:00:00 GMT',
      'Mon, 06 Jan 2025 00:00:00 GMT'
    ]);
    album.tracks.forEach((track, i) => { track.episode = album.tracks.length - i; });

    const state = feedReducer(makeState(album), { type: 'FIX_TRACK_ORDER' });

    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 3', 'Track 2', 'Track 1']);
    expect(state.album.tracks.map(t => t.episode)).toEqual([1, 2, 3]);
    expect(descends(trackTimes(state))).toBe(true);
  });

  it('spreads an import whose tracks all share one date', () => {
    const state = feedReducer(
      makeState(videoWith([ALBUM_PUB_DATE, ALBUM_PUB_DATE, ALBUM_PUB_DATE])),
      { type: 'FIX_TRACK_ORDER' }
    );
    expect(descends(trackTimes(state))).toBe(true);
  });

  it('leaves an already-correct album alone', () => {
    const album = videoWith([
      'Sat, 01 Feb 2025 00:02:00 GMT',
      'Sat, 01 Feb 2025 00:01:00 GMT',
      'Sat, 01 Feb 2025 00:00:00 GMT'
    ]);
    const state = feedReducer(makeState(album), { type: 'FIX_TRACK_ORDER' });
    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 1', 'Track 2', 'Track 3']);
    expect(trackDates(state)).toEqual(album.tracks.map(t => t.pubDate));
  });

  it('marks the feed dirty so the fix gets saved', () => {
    const state = feedReducer(
      makeState(videoWith([ALBUM_PUB_DATE, ALBUM_PUB_DATE])),
      { type: 'FIX_TRACK_ORDER' }
    );
    expect(state.isDirty).toBe(true);
  });
});

describe('feedReducer video feeds', () => {
  it('applies the same date ordering to the video feed', () => {
    const video = albumWith([]);
    video.medium = 'video';
    const state = feedReducer(
      { ...makeState(createEmptyAlbum()), feedType: 'video', videoFeed: video },
      { type: 'ADD_TRACK', payload: createEmptyTrack(1, 'video/mp4') }
    );
    expect(state.videoFeed!.tracks[0].pubDate).toBe(ALBUM_PUB_DATE);
  });
});

describe('feedReducer publisher role', () => {
  const remote = (feedGuid: string, rel?: string): RemoteItem => ({
    ...createEmptyRemoteItem(),
    feedGuid,
    ...(rel === undefined ? {} : { rel })
  });
  const publisherState = (items: RemoteItem[]): FeedState => ({
    ...makeState(createEmptyAlbum()),
    feedType: 'publisher',
    publisherFeed: { ...createEmptyPublisherFeed(), remoteItems: items }
  });

  it('sets the role on every catalog item', () => {
    const state = feedReducer(
      publisherState([remote('a'), remote('b', 'artist')]),
      { type: 'SET_PUBLISHER_ROLE', payload: 'label' }
    );
    expect(state.publisherFeed!.remoteItems.map(i => i.rel)).toEqual(['label', 'label']);
    expect(state.isDirty).toBe(true);
  });

  it('removes rel from every item for "Not stated"', () => {
    const state = feedReducer(
      publisherState([remote('a', 'label'), remote('b', 'label')]),
      { type: 'SET_PUBLISHER_ROLE', payload: '' }
    );
    expect(state.publisherFeed!.remoteItems.every(i => !('rel' in i))).toBe(true);
  });

  it('gives a new catalog item the role the catalog states', () => {
    const state = feedReducer(
      publisherState([remote('a', 'artist')]),
      { type: 'ADD_REMOTE_ITEM', payload: remote('b') }
    );
    expect(state.publisherFeed!.remoteItems[1].rel).toBe('artist');
  });

  it('leaves a new item without a role when the catalog states none or differs', () => {
    const none = feedReducer(publisherState([remote('a')]), { type: 'ADD_REMOTE_ITEM', payload: remote('b') });
    const mixed = feedReducer(
      publisherState([remote('a', 'artist'), remote('b', 'label')]),
      { type: 'ADD_REMOTE_ITEM', payload: remote('c') }
    );
    expect(none.publisherFeed!.remoteItems[1]).not.toHaveProperty('rel');
    expect(mixed.publisherFeed!.remoteItems[2]).not.toHaveProperty('rel');
  });
});

describe('feedReducer feed check', () => {
  const imported = (): Album => ({
    ...albumWith([ALBUM_PUB_DATE, ALBUM_PUB_DATE]),
    imageUrl: 'https://example.com/art.jpg',
    tracks: albumWith([ALBUM_PUB_DATE, ALBUM_PUB_DATE]).tracks.map((t, i) => ({ ...t, enclosureUrl: `https://example.com/${i}.mp3` }))
  });
  const finding: FeedIssue = { code: 'transcripts-multiple', level: 'should', area: 'tracks', message: 'two transcripts', itemIndex: 1 };

  const openAfterImport = () => {
    const state = feedReducer(makeState(createEmptyAlbum()), { type: 'SET_ALBUM', payload: imported() });
    return feedReducer(state, { type: 'OPEN_FEED_CHECK', payload: { sourceFindings: [finding] } });
  };

  it('opens, binds findings to tracks by document order, and starts a link run', () => {
    const state = openAfterImport();
    expect(state.feedCheck.open).toBe(true);
    expect(state.feedCheck.feedType).toBe('album');
    expect(state.feedCheck.sourceFindings[0].trackId).toBe(state.album.tracks[1].id);
    expect(state.feedCheck.linkRun?.id).toBe(1);
    expect(state.feedCheck.linkRun?.targets.map(t => t.url)).toEqual([
      'https://example.com/art.jpg', 'https://example.com/0.mp3', 'https://example.com/1.mp3'
    ]);
  });

  it('checks at most LINK_CHECK_LIMIT links in one run', () => {
    const big = { ...imported(), tracks: Array.from({ length: 150 }, (_, i) => ({ ...createEmptyTrack(i + 1), enclosureUrl: `https://example.com/${i}.mp3` })) };
    const state = feedReducer(feedReducer(makeState(createEmptyAlbum()), { type: 'SET_ALBUM', payload: big }), { type: 'OPEN_FEED_CHECK' });
    expect(state.feedCheck.linkRun?.targets).toHaveLength(LINK_CHECK_LIMIT);
    expect(state.feedCheck.linkRun?.targets[0].url).toBe('https://example.com/art.jpg');
  });

  it('keeps findings and results when closed and reopened', () => {
    let state = openAfterImport();
    state = feedReducer(state, { type: 'LINK_CHECK_RESULT', payload: { runId: 1, url: 'https://example.com/0.mp3', result: { status: 'broken' } } });
    state = feedReducer(state, { type: 'CLOSE_FEED_CHECK' });
    expect(state.feedCheck.open).toBe(false);
    state = feedReducer(state, { type: 'OPEN_FEED_CHECK' });
    expect(state.feedCheck.linkRun?.id).toBe(1);
    expect(state.feedCheck.links['https://example.com/0.mp3']).toEqual({ status: 'broken' });
    expect(state.feedCheck.sourceFindings).toHaveLength(1);
  });

  it('ignores a result from an earlier run', () => {
    let state = openAfterImport();
    state = feedReducer(state, { type: 'RUN_LINK_CHECK' });
    expect(state.feedCheck.linkRun?.id).toBe(2);
    const stale = feedReducer(state, { type: 'LINK_CHECK_RESULT', payload: { runId: 1, url: 'https://example.com/0.mp3', result: { status: 'broken' } } });
    expect(stale).toBe(state);
  });

  it('Check again clears the previous results', () => {
    let state = openAfterImport();
    state = feedReducer(state, { type: 'LINK_CHECK_RESULT', payload: { runId: 1, url: 'https://example.com/0.mp3', result: { status: 'ok' } } });
    state = feedReducer(state, { type: 'RUN_LINK_CHECK' });
    expect(state.feedCheck.links).toEqual({});
  });

  it('resets on every whole-feed swap but never reuses a run id', () => {
    const swaps = [
      { type: 'SET_ALBUM' as const, payload: imported() },
      { type: 'SET_VIDEO_FEED' as const, payload: imported() },
      { type: 'SET_PUBLISHER_FEED' as const, payload: createEmptyPublisherFeed() },
      { type: 'CREATE_NEW_VIDEO_FEED' as const },
      { type: 'CREATE_NEW_PUBLISHER_FEED' as const },
      { type: 'RESET' as const }
    ];
    for (const swap of swaps) {
      const state = feedReducer(openAfterImport(), swap);
      expect(state.feedCheck).toEqual({ ...emptyFeedCheck(), runSeq: 1 });
    }
    const reopened = feedReducer(feedReducer(openAfterImport(), { type: 'RESET' }), { type: 'OPEN_FEED_CHECK' });
    expect(reopened.feedCheck.linkRun?.id).toBe(2);
  });

  it('keeps the panel when a publish re-dispatches the same publisher feed', () => {
    const publisher = createEmptyPublisherFeed();
    const publisherFinding: FeedIssue = { code: 'publisher-items-dropped', level: 'should', area: 'file', message: 'items' };
    let state = feedReducer(makeState(createEmptyAlbum()), { type: 'SET_PUBLISHER_FEED', payload: publisher });
    state = feedReducer(state, { type: 'OPEN_FEED_CHECK', payload: { sourceFindings: [publisherFinding] } });
    const before = state.feedCheck;

    // PublishSection: same GUID, rewritten catalog URLs.
    state = feedReducer(state, { type: 'SET_PUBLISHER_FEED', payload: { ...publisher, lastBuildDate: 'later' } });
    expect(state.feedCheck).toBe(before);

    // A different publisher feed still resets.
    state = feedReducer(state, { type: 'SET_PUBLISHER_FEED', payload: createEmptyPublisherFeed() });
    expect(state.feedCheck.open).toBe(false);
    expect(state.feedCheck.sourceFindings).toEqual([]);
  });

  it('drops the findings and checks again after a switch to another feed type', () => {
    let state = openAfterImport();
    state = feedReducer(state, { type: 'SET_FEED_TYPE', payload: 'publisher' });
    state = feedReducer({ ...state, publisherFeed: createEmptyPublisherFeed() }, { type: 'OPEN_FEED_CHECK' });
    expect(state.feedCheck.feedType).toBe('publisher');
    expect(state.feedCheck.sourceFindings).toEqual([]);
    expect(state.feedCheck.linkRun?.id).toBe(2);
  });
});

describe('feedReducer SET_TRACK_ENCLOSURE_URL and SET_TRACK_MEASURED', () => {
  const OLD = 'https://artist.example/1.mp3';
  const NEW = 'https://artist.example/2.flac';
  const withFile = (): FeedState => {
    const album = albumWith(['Sat, 01 Feb 2025 00:02:00 GMT', 'Sat, 01 Feb 2025 00:01:00 GMT']);
    album.tracks[1] = { ...album.tracks[1], enclosureUrl: OLD, enclosureLength: '4000000', enclosureType: 'audio/mpeg' };
    return makeState(album);
  };
  const type = (state: FeedState, trackId: string, url: string, duration?: string) => feedReducer(state, {
    type: 'SET_TRACK_ENCLOSURE_URL', payload: { trackId, url, enclosureType: 'audio/flac', duration }
  });
  const measured = (state: FeedState, trackId: string, url: string, bytes = 41_667_743, guess = false) => feedReducer(state, {
    type: 'SET_TRACK_MEASURED', payload: { trackId, url, size: { bytes, guess } }
  });

  it('a new URL drops the old size, sets the type, and takes the new size', () => {
    let state = withFile();
    const { id } = state.album.tracks[1];
    state = type(state, id, NEW);
    expect(state.album.tracks[1]).toMatchObject({ enclosureUrl: NEW, enclosureType: 'audio/flac', enclosureLength: '' });
    state = measured(state, id, NEW);
    expect(state.album.tracks[1]).toMatchObject({ enclosureLength: '41667743', enclosureLengthGuess: false });
    expect(state.isDirty).toBe(true);
  });

  it('a pasted Nostr video brings its own duration', () => {
    const state = withFile();
    expect(type(state, state.album.tracks[1].id, NEW, '00:04:00').album.tracks[1].duration).toBe('00:04:00');
  });

  it('follows the track through a reorder, and into the feed type the user left', () => {
    let state = withFile();
    const { id } = state.album.tracks[1];
    state = type(state, id, NEW);
    state = feedReducer(state, { type: 'REORDER_TRACKS', payload: { fromIndex: 1, toIndex: 0 } });
    state = feedReducer(state, { type: 'CREATE_NEW_VIDEO_FEED' });
    state = measured(state, id, NEW);
    expect(state.feedType).toBe('video');
    expect(state.album.tracks[0].enclosureLength).toBe('41667743');
    expect(state.album.tracks[1].enclosureLength).toBe('');
  });

  it('reaches a track of the video feed', () => {
    let state = feedReducer(withFile(), { type: 'CREATE_NEW_VIDEO_FEED' });
    state = { ...state, videoFeed: { ...state.videoFeed!, tracks: [{ ...createEmptyTrack(1), enclosureUrl: NEW }] } };
    state = measured(state, state.videoFeed!.tracks[0].id, NEW);
    expect(state.videoFeed!.tracks[0].enclosureLength).toBe('41667743');
  });

  it('changes nothing for a track that went, another URL, or a size already known', () => {
    const state = withFile();
    const { id } = state.album.tracks[1];
    expect(measured(state, 'no-such-track', OLD)).toBe(state);
    expect(type(state, 'no-such-track', NEW)).toBe(state);
    expect(measured(state, id, NEW)).toBe(state);
    expect(measured(state, id, OLD, 1_600_000, true)).toBe(state);
    const known = measured(state, id, OLD);
    expect(measured(known, id, OLD)).toBe(known);
  });
});

describe('feedReducer SET_ALTERNATE_ENCLOSURE_MEASURED', () => {
  // A size or height lookup lands up to ~10 s after it starts. It names the
  // track and the version by id, so it lands right whatever the user did meanwhile.
  const FLAC = 'https://example.com/1.flac';
  const withVersion = (version: Partial<AlternateEnclosure> = {}): FeedState => {
    const album = albumWith(['Sat, 01 Feb 2025 00:02:00 GMT', 'Sat, 01 Feb 2025 00:01:00 GMT']);
    album.tracks[1].alternateEnclosures = [{ id: 'v', type: 'audio/flac', sources: [{ uri: FLAC }], ...version }];
    return makeState(album);
  };
  const measured = (state: FeedState, trackId: string, url = FLAC) => feedReducer(state, {
    type: 'SET_ALTERNATE_ENCLOSURE_MEASURED', payload: { trackId, versionId: 'v', url, field: 'length', value: '31200000' }
  });

  it('writes the size to that version, wherever its track is now', () => {
    let state = withVersion();
    const trackId = state.album.tracks[1].id;
    state = feedReducer(state, { type: 'REORDER_TRACKS', payload: { fromIndex: 1, toIndex: 0 } });
    state = measured(state, trackId);
    expect(state.album.tracks[0].alternateEnclosures![0].length).toBe('31200000');
    expect(state.album.tracks[1].alternateEnclosures).toBeUndefined();
    expect(state.isDirty).toBe(true);
  });

  it('matches the URL without its surrounding spaces', () => {
    const state = withVersion({ sources: [{ uri: ` ${FLAC} ` }] });
    expect(measured(state, state.album.tracks[1].id).album.tracks[1].alternateEnclosures![0].length).toBe('31200000');
  });

  it('changes nothing if, meanwhile, the URL changed, a size was typed, or the version or track went', () => {
    for (const state of [withVersion({ sources: [{ uri: 'https://example.com/2.flac' }] }), withVersion({ length: '42' }), withVersion({ id: 'w' })]) {
      expect(measured(state, state.album.tracks[1].id)).toBe(state);
    }
    const state = withVersion();
    expect(measured(state, 'no-such-track')).toBe(state);
  });

  it('writes a measured video height the same way, unless one was typed', () => {
    const MP4 = 'https://example.com/1.mp4';
    const height = (state: FeedState) => feedReducer(state, {
      type: 'SET_ALTERNATE_ENCLOSURE_MEASURED', payload: { trackId: state.album.tracks[1].id, versionId: 'v', url: MP4, field: 'height', value: '1080' }
    });
    const video = withVersion({ type: 'video/mp4', length: '58390859', sources: [{ uri: MP4 }] });
    expect(height(video).album.tracks[1].alternateEnclosures![0]).toMatchObject({ height: '1080', length: '58390859' });
    const typed = withVersion({ type: 'video/mp4', height: '720', sources: [{ uri: MP4 }] });
    expect(height(typed)).toBe(typed);
  });
});

describe('feedReducer SET_PUBLISHER_GUID', () => {
  // A Podcast Index lookup lands after a network round trip. It names the
  // publisher by URL, so it can't write over an edit made meanwhile.
  const URL_A = 'https://example.com/artist.xml';
  // Built inline, not with makeState: the Desktop App's copy of this file has
  // its own makeState, and this block reaches it through the sync.
  const withPublisher = (fields: Partial<Album>): FeedState => ({
    feedType: 'album',
    album: { ...createEmptyAlbum(), ...fields },
    videoFeed: null,
    publisherFeed: null,
    isDirty: false,
    publisherFeedInstance: 0,
    feedCheck: emptyFeedCheck(),
    knownFeeds: []
  });
  const found = (state: FeedState, feedUrl = URL_A) =>
    feedReducer(state, { type: 'SET_PUBLISHER_GUID', payload: { feedUrl, feedGuid: 'artist-guid' } });

  it('sets the GUID and keeps the rel an imported feed states', () => {
    const state = found(withPublisher({ publisher: { feedGuid: '', feedUrl: URL_A, rel: 'artist' } }));
    expect(state.album.publisher).toEqual({ feedGuid: 'artist-guid', feedUrl: URL_A, rel: 'artist' });
    expect(state.isDirty).toBe(true);
  });

  it('keeps the other publishers', () => {
    const label = { feedGuid: 'label-guid', feedUrl: 'https://example.com/label.xml', rel: 'label' };
    const state = found(withPublisher({ publisher: { feedGuid: '', feedUrl: URL_A }, additionalPublishers: [label] }));
    expect(state.album.additionalPublishers).toEqual([label]);
  });

  it('changes nothing when the URL was edited meanwhile', () => {
    const state = withPublisher({ publisher: { feedGuid: '', feedUrl: 'https://example.com/artist.xm' } });
    expect(found(state)).toBe(state);
  });
});

describe('feedReducer RENEW_GUIDS', () => {
  const stateWith = (fields: Partial<FeedState> = {}): FeedState => ({
    feedType: 'album',
    album: {
      ...createEmptyAlbum(),
      podcastGuid: 'old-feed',
      title: 'Old single',
      tracks: [1, 2].map(n => ({
        ...createEmptyTrack(n),
        id: `id-${n}`,
        guid: `guid-${n}`,
        title: `Song ${n}`,
        enclosureUrl: `https://example.com/${n}.mp3`
      }))
    },
    videoFeed: null,
    publisherFeed: null,
    isDirty: false,
    publisherFeedInstance: 0,
    feedCheck: emptyFeedCheck(),
    knownFeeds: [],
    ...fields
  });
  const guids = (album: Album) => album.tracks.map(t => t.guid);
  const matched = (state: FeedState) => [...trackGuidMatches(state.album, state.knownFeeds).keys()];

  it('replaces the feed GUID only, and then the kept track GUIDs match the old feed', () => {
    const state = feedReducer(stateWith(), { type: 'RENEW_GUIDS', payload: { podcastGuid: 'new-feed' } });
    expect(state.album.podcastGuid).toBe('new-feed');
    expect(guids(state.album)).toEqual(['guid-1', 'guid-2']);
    expect(matched(state)).toEqual(['id-1', 'id-2']);
    expect(state.isDirty).toBe(true);
  });

  it('replaces the feed and every track GUID, and then nothing matches', () => {
    const before = stateWith();
    const state = feedReducer(before, {
      type: 'RENEW_GUIDS',
      payload: { podcastGuid: 'new-feed', trackGuids: freshTrackGuids(before.album.tracks) }
    });
    expect(state.album.podcastGuid).toBe('new-feed');
    expect(guids(state.album)).not.toContain('guid-1');
    expect(guids(state.album)).not.toContain('guid-2');
    expect(new Set(guids(state.album)).size).toBe(2);
    expect(matched(state)).toEqual([]);
    expect(guids(before.album)).toEqual(['guid-1', 'guid-2']);
  });

  it('replaces one track by its id, and touches nothing else', () => {
    const before = stateWith();
    const reordered = feedReducer(before, { type: 'REORDER_TRACKS', payload: { fromIndex: 1, toIndex: 0 } });
    const state = feedReducer(reordered, { type: 'RENEW_GUIDS', payload: { trackGuids: { 'id-1': 'fresh' } } });
    expect(state.album.podcastGuid).toBe('old-feed');
    expect(guids(state.album)).toEqual(['guid-2', 'fresh']);
    expect(state.knownFeeds).toBe(before.knownFeeds);
  });

  it('ignores a track that is gone', () => {
    const state = feedReducer(stateWith(), { type: 'RENEW_GUIDS', payload: { trackGuids: { gone: 'fresh' } } });
    expect(guids(state.album)).toEqual(['guid-1', 'guid-2']);
  });

  it('works on the video feed in video mode, and leaves the album alone', () => {
    const { album } = stateWith();
    const state = feedReducer(
      stateWith({ feedType: 'video', videoFeed: { ...album, medium: 'video' } }),
      { type: 'RENEW_GUIDS', payload: { podcastGuid: 'new-video', trackGuids: { 'id-1': 'fresh' } } }
    );
    expect(state.videoFeed!.podcastGuid).toBe('new-video');
    expect(guids(state.videoFeed!)).toEqual(['fresh', 'guid-2']);
    expect(state.album.podcastGuid).toBe('old-feed');
    expect(guids(state.album)).toEqual(['guid-1', 'guid-2']);
  });

  it('never changes a track GUID when a track or the feed is edited', () => {
    let state = stateWith();
    state = feedReducer(state, { type: 'UPDATE_TRACK', payload: { index: 0, track: { title: 'Renamed', enclosureUrl: 'https://example.com/new.mp3' } } });
    state = feedReducer(state, { type: 'UPDATE_ALBUM', payload: { title: 'Renamed', podcastGuid: 'typed-feed' } });
    state = feedReducer(state, { type: 'ADD_TRACK', payload: createEmptyTrack(3) });
    expect(guids(state.album).slice(0, 2)).toEqual(['guid-1', 'guid-2']);
  });

  it('an opened feed that keeps its own GUID never matches, whatever else was opened', () => {
    let state = feedReducer(stateWith(), { type: 'CLAIM_TRACK_GUIDS' });
    // Another published feed with the same track GUIDs is opened next.
    state = feedReducer(state, { type: 'SET_ALBUM', payload: { ...state.album, podcastGuid: 'ep-feed', title: 'EP' } });
    state = feedReducer(state, { type: 'CLAIM_TRACK_GUIDS' });
    expect(matched(state)).toEqual([]);
    // And the first one again.
    state = feedReducer(state, { type: 'SET_ALBUM', payload: { ...state.album, podcastGuid: 'old-feed', title: 'Old single' } });
    state = feedReducer(state, { type: 'CLAIM_TRACK_GUIDS' });
    expect(matched(state)).toEqual([]);
  });

  it('matches when the GUID field of an opened feed is typed over, until the old GUID is back', () => {
    let state = feedReducer(stateWith(), { type: 'CLAIM_TRACK_GUIDS' });
    state = feedReducer(state, { type: 'UPDATE_ALBUM', payload: { podcastGuid: 'typed-feed' } });
    expect(matched(state)).toEqual(['id-1', 'id-2']);
    state = feedReducer(state, { type: 'UPDATE_ALBUM', payload: { podcastGuid: 'OLD-FEED ' } });
    expect(matched(state)).toEqual([]);
  });

  it('keeping the GUIDs ends the match, for this feed only', () => {
    let state = feedReducer(stateWith(), { type: 'RENEW_GUIDS', payload: { podcastGuid: 'new-feed' } });
    expect(matched(state)).toHaveLength(2);
    state = feedReducer(state, { type: 'CLAIM_TRACK_GUIDS' });
    expect(matched(state)).toEqual([]);
    expect(guids(state.album)).toEqual(['guid-1', 'guid-2']);
    // The old feed is still quiet, and the next copy still warns.
    expect(trackGuidMatches({ ...state.album, podcastGuid: 'old-feed' }, state.knownFeeds).size).toBe(0);
    state = feedReducer(state, { type: 'RENEW_GUIDS', payload: { podcastGuid: 'third-feed' } });
    expect(matched(state)).toHaveLength(2);
  });

  it('a blank start never matches when its GUID is replaced before a track has a file', () => {
    const blank: Album = { ...createEmptyAlbum(), tracks: [createEmptyTrack(1)] };
    const state = feedReducer(stateWith({ album: blank }), { type: 'RENEW_GUIDS', payload: { podcastGuid: 'new-feed' } });
    expect(matched(state)).toEqual([]);
  });

  it('remembers nothing for a publisher feed', () => {
    const before = stateWith({ feedType: 'publisher', publisherFeed: createEmptyPublisherFeed() });
    expect(feedReducer(before, { type: 'CLAIM_TRACK_GUIDS' })).toBe(before);
  });

  it('keeps the known feeds across New and a reset', () => {
    let state = feedReducer(stateWith(), { type: 'CLAIM_TRACK_GUIDS' });
    const known = state.knownFeeds;
    expect(known).toHaveLength(1);
    state = feedReducer(state, { type: 'SET_ALBUM', payload: createEmptyAlbum() });
    expect(state.knownFeeds).toBe(known);
    expect(feedReducer(state, { type: 'RESET' }).knownFeeds).toBe(known);
  });
});

describe('RENEW_GUIDS and the imported file name', () => {
  const album = (): Album => ({ ...albumWith([ALBUM_PUB_DATE]), podcastGuid: 'old', sourceFileName: 'feed.xml' });
  const renew = (payload: { podcastGuid?: string; trackGuids?: Record<string, string> }) =>
    feedReducer(makeState(album()), { type: 'RENEW_GUIDS', payload }).album.sourceFileName;

  it('drops the name when feed and tracks get new GUIDs: that is a new album', () => {
    expect(renew({ podcastGuid: 'new', trackGuids: freshTrackGuids(album().tracks) })).toBeUndefined();
  });

  it('keeps the name when only the feed or only its tracks get one: that is the same album', () => {
    expect(renew({ podcastGuid: 'new' })).toBe('feed.xml');
    expect(renew({ trackGuids: freshTrackGuids(album().tracks) })).toBe('feed.xml');
  });
});
