import { describe, it, expect } from 'vitest';
import { newTrackPubDate, nextTrackPubDate, ordersByTrackNumber, resequenceTrackDates, trackOrderIssue, TRACK_DATE_STEP_MS } from './trackOrder';
import { createEmptyTrack } from '../types/feed';
import type { Track } from '../types/feed';

const ALBUM_PUB_DATE = 'Sat, 01 Feb 2025 00:00:00 GMT';

// Build a track list from pubDate strings (undefined = an unparseable date).
const makeTracks = (pubDates: (string | undefined)[]): Track[] =>
  pubDates.map((pubDate, i) => ({ ...createEmptyTrack(i + 1), pubDate: pubDate ?? 'not a date' }));

const datesOf = (tracks: Track[]) => tracks.map(t => t.pubDate);
const timesOf = (tracks: Track[]) => tracks.map(t => Date.parse(t.pubDate));

describe('nextTrackPubDate', () => {
  it('uses the album pubDate for the first track', () => {
    expect(nextTrackPubDate([], ALBUM_PUB_DATE)).toBe(ALBUM_PUB_DATE);
  });

  it('returns one step older than the current oldest track', () => {
    const tracks = makeTracks([
      'Sat, 01 Feb 2025 00:02:00 GMT',
      'Sat, 01 Feb 2025 00:01:00 GMT'
    ]);
    expect(nextTrackPubDate(tracks, ALBUM_PUB_DATE)).toBe('Sat, 01 Feb 2025 00:00:00 GMT');
  });

  it('anchors on the oldest track even when the list is out of order', () => {
    const tracks = makeTracks([
      'Sat, 01 Feb 2025 00:01:00 GMT',
      'Sat, 01 Feb 2025 00:05:00 GMT'
    ]);
    expect(nextTrackPubDate(tracks, ALBUM_PUB_DATE)).toBe('Sat, 01 Feb 2025 00:00:00 GMT');
  });

  it('appending repeatedly produces a strictly descending ladder', () => {
    let tracks: Track[] = [];
    for (let i = 0; i < 4; i++) {
      const pubDate = nextTrackPubDate(tracks, ALBUM_PUB_DATE);
      tracks = [...tracks, { ...createEmptyTrack(i + 1), pubDate }];
    }
    const times = timesOf(tracks);
    expect(times.every((t, i) => i === 0 || t < times[i - 1])).toBe(true);
  });

  it('falls back to now when the album pubDate is unparseable', () => {
    const before = Date.now();
    const result = Date.parse(nextTrackPubDate([], 'nonsense'));
    expect(Number.isFinite(result)).toBe(true);
    // toUTCString() truncates to whole seconds, so allow a second of slack either way.
    expect(result).toBeGreaterThanOrEqual(before - 1000);
    expect(result).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it('ignores unparseable track dates', () => {
    const tracks = makeTracks([undefined, 'Sat, 01 Feb 2025 00:01:00 GMT']);
    expect(nextTrackPubDate(tracks, ALBUM_PUB_DATE)).toBe('Sat, 01 Feb 2025 00:00:00 GMT');
  });
});

describe('resequenceTrackDates', () => {
  it('flips creation-order timestamps so track 1 is newest', () => {
    // The actual bug: tracks added one at a time each got "now", so they ascend.
    const tracks = makeTracks([
      'Sat, 01 Feb 2025 00:00:00 GMT',
      'Sat, 01 Feb 2025 00:01:00 GMT',
      'Sat, 01 Feb 2025 00:02:00 GMT'
    ]);
    expect(datesOf(resequenceTrackDates(tracks, ALBUM_PUB_DATE))).toEqual([
      'Sat, 01 Feb 2025 00:02:00 GMT',
      'Sat, 01 Feb 2025 00:01:00 GMT',
      'Sat, 01 Feb 2025 00:00:00 GMT'
    ]);
  });

  it('leaves an already-descending list untouched', () => {
    const tracks = makeTracks([
      'Sat, 01 Feb 2025 00:02:00 GMT',
      'Sat, 01 Feb 2025 00:01:00 GMT',
      'Sat, 01 Feb 2025 00:00:00 GMT'
    ]);
    const result = resequenceTrackDates(tracks, ALBUM_PUB_DATE);
    expect(datesOf(result)).toEqual(datesOf(tracks));
    // Unchanged tracks keep their identity, so React sees no needless churn.
    result.forEach((track, i) => expect(track).toBe(tracks[i]));
  });

  it('is idempotent', () => {
    const tracks = makeTracks([
      'Sat, 01 Feb 2025 00:00:00 GMT',
      'Sat, 01 Feb 2025 00:01:00 GMT',
      'Sat, 01 Feb 2025 00:02:00 GMT'
    ]);
    const once = resequenceTrackDates(tracks, ALBUM_PUB_DATE);
    expect(datesOf(resequenceTrackDates(once, ALBUM_PUB_DATE))).toEqual(datesOf(once));
  });

  it('spreads identical dates one step apart', () => {
    const tracks = makeTracks([ALBUM_PUB_DATE, ALBUM_PUB_DATE, ALBUM_PUB_DATE]);
    const times = timesOf(resequenceTrackDates(tracks, ALBUM_PUB_DATE));
    expect(times).toEqual([
      Date.parse(ALBUM_PUB_DATE),
      Date.parse(ALBUM_PUB_DATE) - TRACK_DATE_STEP_MS,
      Date.parse(ALBUM_PUB_DATE) - 2 * TRACK_DATE_STEP_MS
    ]);
  });

  it('preserves genuinely distinct dates rather than regenerating a ladder', () => {
    // An episodic feed with real weekly dates, listed oldest-first.
    const tracks = makeTracks([
      'Mon, 06 Jan 2025 00:00:00 GMT',
      'Mon, 13 Jan 2025 00:00:00 GMT',
      'Mon, 20 Jan 2025 00:00:00 GMT'
    ]);
    expect(datesOf(resequenceTrackDates(tracks, ALBUM_PUB_DATE))).toEqual([
      'Mon, 20 Jan 2025 00:00:00 GMT',
      'Mon, 13 Jan 2025 00:00:00 GMT',
      'Mon, 06 Jan 2025 00:00:00 GMT'
    ]);
  });

  it('ladders from the album pubDate when no track has a usable date', () => {
    const tracks = makeTracks([undefined, undefined]);
    expect(datesOf(resequenceTrackDates(tracks, ALBUM_PUB_DATE))).toEqual([
      'Sat, 01 Feb 2025 00:00:00 GMT',
      'Fri, 31 Jan 2025 23:59:00 GMT'
    ]);
  });

  it('always returns a strictly descending list', () => {
    const tracks = makeTracks([
      undefined,
      'Sat, 01 Feb 2025 00:00:00 GMT',
      'Sat, 01 Feb 2025 00:00:00 GMT',
      'Mon, 20 Jan 2025 00:00:00 GMT'
    ]);
    const times = timesOf(resequenceTrackDates(tracks, ALBUM_PUB_DATE));
    expect(times.every(t => Number.isFinite(t))).toBe(true);
    expect(times.every((t, i) => i === 0 || t < times[i - 1])).toBe(true);
  });

  it('is a no-op on an empty list', () => {
    expect(resequenceTrackDates([], ALBUM_PUB_DATE)).toEqual([]);
  });
});

describe('trackOrderIssue on a video feed', () => {
  it('flags creation-order timestamps as a date problem', () => {
    const tracks = makeTracks([
      'Sat, 01 Feb 2025 00:00:00 GMT',
      'Sat, 01 Feb 2025 00:01:00 GMT',
      'Sat, 01 Feb 2025 00:02:00 GMT'
    ]);
    expect(trackOrderIssue(tracks, 'video')).toBe('dates');
  });

  it('flags identical dates, since apps are free to order a tie either way', () => {
    expect(trackOrderIssue(makeTracks([ALBUM_PUB_DATE, ALBUM_PUB_DATE]), 'video')).toBe('dates');
  });

  it('flags unparseable dates', () => {
    expect(trackOrderIssue(makeTracks([undefined, undefined]), 'video')).toBe('dates');
  });

  it('flags descending episode numbers as a reversed import', () => {
    // A newest-first podcast feed: item 1 in the XML is the last track.
    const tracks = makeTracks([
      'Mon, 20 Jan 2025 00:00:00 GMT',
      'Mon, 13 Jan 2025 00:00:00 GMT',
      'Mon, 06 Jan 2025 00:00:00 GMT'
    ]);
    tracks.forEach((track, i) => { track.episode = tracks.length - i; });
    expect(trackOrderIssue(tracks, 'video')).toBe('reversed');
  });

  it('prefers "reversed" over "dates" when both look wrong', () => {
    const tracks = makeTracks([ALBUM_PUB_DATE, ALBUM_PUB_DATE]);
    tracks[0].episode = 2;
    tracks[1].episode = 1;
    expect(trackOrderIssue(tracks, 'video')).toBe('reversed');
  });

  it('returns null for a correctly ordered album', () => {
    const tracks = makeTracks([
      'Sat, 01 Feb 2025 00:02:00 GMT',
      'Sat, 01 Feb 2025 00:01:00 GMT',
      'Sat, 01 Feb 2025 00:00:00 GMT'
    ]);
    tracks.forEach((track, i) => { track.episode = i + 1; });
    expect(trackOrderIssue(tracks, 'video')).toBeNull();
  });

  it('returns null for a single track', () => {
    expect(trackOrderIssue(makeTracks([ALBUM_PUB_DATE]), 'video')).toBeNull();
  });

  it('returns null for an empty list', () => {
    expect(trackOrderIssue([], 'video')).toBeNull();
  });

  it('does not flag ascending episode numbers on a well-dated album', () => {
    const tracks = makeTracks([
      'Sat, 01 Feb 2025 00:01:00 GMT',
      'Sat, 01 Feb 2025 00:00:00 GMT'
    ]);
    tracks[0].episode = 1;
    tracks[1].episode = 2;
    expect(trackOrderIssue(tracks, 'video')).toBeNull();
  });

  it('clears once resequenceTrackDates has run', () => {
    const tracks = makeTracks([
      'Sat, 01 Feb 2025 00:00:00 GMT',
      'Sat, 01 Feb 2025 00:00:00 GMT',
      'Sat, 01 Feb 2025 00:02:00 GMT'
    ]);
    expect(trackOrderIssue(resequenceTrackDates(tracks, ALBUM_PUB_DATE), 'video')).toBeNull();
  });
});

describe('ordersByTrackNumber', () => {
  it('is true for music and false for video', () => {
    expect(ordersByTrackNumber('music')).toBe(true);
    expect(ordersByTrackNumber('video')).toBe(false);
  });
});

describe('newTrackPubDate', () => {
  const NOW = new Date('2026-12-20T17:41:06Z');

  it('gives a new music track the current time, newer than every track above it', () => {
    // Strange Love, 2026-12-20: a track added today got 11 Feb (oldest minus a minute), so
    // the feed said the newest track was the oldest.
    const tracks = makeTracks(['Thu, 21 May 2026 09:01:06 GMT', 'Wed, 11 Feb 2026 05:56:00 GMT']);
    expect(newTrackPubDate('music', tracks, ALBUM_PUB_DATE, NOW)).toBe('Sun, 20 Dec 2026 17:41:06 GMT');
  });

  it('gives the first music track the current time, not the album date', () => {
    expect(newTrackPubDate('music', [], ALBUM_PUB_DATE, NOW)).toBe('Sun, 20 Dec 2026 17:41:06 GMT');
  });

  it('keeps the descending ladder for a video feed', () => {
    const tracks = makeTracks(['Sat, 01 Feb 2025 00:01:00 GMT']);
    expect(newTrackPubDate('video', tracks, ALBUM_PUB_DATE, NOW)).toBe(nextTrackPubDate(tracks, ALBUM_PUB_DATE));
  });
});

describe('trackOrderIssue on a music album', () => {
  const numbered = (dates: string[], numbers: (number | undefined)[]) =>
    makeTracks(dates).map((t, i) => ({ ...t, episode: numbers[i] }));

  it('accepts any dates when the track numbers ascend', () => {
    // A track added later carries a newer date at the bottom of the list. Apps order by number.
    const tracks = numbered(
      ['Thu, 21 May 2026 09:01:06 GMT', 'Wed, 11 Feb 2026 06:01:00 GMT', 'Sun, 20 Dec 2026 17:41:06 GMT'],
      [1, 2, 3]
    );
    expect(trackOrderIssue(tracks, 'music')).toBeNull();
  });

  it('accepts identical and unparseable dates', () => {
    expect(trackOrderIssue(makeTracks([ALBUM_PUB_DATE, ALBUM_PUB_DATE]), 'music')).toBeNull();
    expect(trackOrderIssue(makeTracks([undefined, undefined]), 'music')).toBeNull();
  });

  it('falls back to trackNumber where a track has no episode', () => {
    const tracks = numbered([ALBUM_PUB_DATE, ALBUM_PUB_DATE, ALBUM_PUB_DATE], [1, undefined, 3]);
    expect(trackOrderIssue(tracks, 'music')).toBeNull();
  });

  it('flags numbers that do not ascend down the list', () => {
    expect(trackOrderIssue(numbered([ALBUM_PUB_DATE, ALBUM_PUB_DATE, ALBUM_PUB_DATE], [1, 3, 2]), 'music')).toBe('numbers');
  });

  it('flags a repeated number, since a tie leaves the order up to the app', () => {
    expect(trackOrderIssue(numbered([ALBUM_PUB_DATE, ALBUM_PUB_DATE], [1, 1]), 'music')).toBe('numbers');
  });

  it('still flags a reversed import first', () => {
    expect(trackOrderIssue(numbered([ALBUM_PUB_DATE, ALBUM_PUB_DATE, ALBUM_PUB_DATE], [3, 2, 1]), 'music')).toBe('reversed');
  });

  it('returns null for one track or none', () => {
    expect(trackOrderIssue(makeTracks([ALBUM_PUB_DATE]), 'music')).toBeNull();
    expect(trackOrderIssue([], 'music')).toBeNull();
  });
});
