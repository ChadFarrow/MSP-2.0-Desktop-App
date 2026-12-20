// Track ordering helpers.
//
// Music: apps order an album by <podcast:season>, then <podcast:episode> (the track number),
// not by date (Chad, 2026-12-20: "we just stick to season and episode"). So a music track's
// pubDate is its real release date: a new track gets the current time, and a reorder changes
// only the numbers. Boost Me Bitch and Podverse sort a music album this way.
//
// Video: apps sort <item>s newest-first by date, so video 1 must carry the *newest* pubDate.
// The generator emits the list verbatim, so these helpers keep "position in the editor list"
// and "pubDate" agreeing for a video feed.

import type { Track } from '../types/feed';
import { isVideoMedium } from '../types/feed';
import { formatRFC822Date } from './dateUtils';

// Gap between consecutive tracks when we have to invent dates.
export const TRACK_DATE_STEP_MS = 60_000;

const parseTime = (value: string | undefined): number | null => {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
};

/**
 * True when apps order this feed's items by track number (season, then <podcast:episode>),
 * so a reorder changes the numbers and leaves every date alone.
 */
export function ordersByTrackNumber(medium: string): boolean {
  return !isVideoMedium(medium);
}

/** The number the generator writes as <podcast:episode> (`xmlGenerator.ts`). */
const writtenNumber = (track: Track): number => {
  const number = track.episode ?? track.trackNumber;
  return Number.isFinite(number) ? number : 0;
};

/** Music: the number for a new track at the end, one more than the highest number in use. */
export function nextTrackNumber(tracks: Track[]): number {
  return tracks.reduce((max, track) => Math.max(max, writtenNumber(track)), 0) + 1;
}

/**
 * Music: the list in track-number order. Stable, so tracks with one number keep their order
 * (`trackOrderIssue` then reports the tie).
 */
export function sortByTrackNumber(tracks: Track[]): Track[] {
  return tracks
    .map((track, i) => ({ track, i }))
    .sort((a, b) => writtenNumber(a.track) - writtenNumber(b.track) || a.i - b.i)
    .map(({ track }) => track);
}

/**
 * Music: number the list top to bottom with its own numbers, sorted ascending and handed out
 * by index, so an album released as singles (tracks 2, 4 and 6) keeps 2, 4 and 6 through a
 * reorder. A tie becomes one more than the number above it. Dates are not touched.
 */
export function renumberTracks(tracks: Track[]): Track[] {
  const numbers = tracks.map(writtenNumber).sort((a, b) => a - b);
  let previous = 0;
  return tracks.map((track, i) => {
    const number = Math.max(numbers[i], previous + 1);
    previous = number;
    return track.episode === number && track.trackNumber === number
      ? track
      : { ...track, trackNumber: number, episode: number };
  });
}

/**
 * pubDate for a new item at the end of the list. Music: the current time, the track's
 * release. Video: one step older than the current oldest video (`nextTrackPubDate`).
 */
export function newTrackPubDate(medium: string, tracks: Track[], albumPubDate: string, now = new Date()): string {
  return ordersByTrackNumber(medium) ? formatRFC822Date(now) : nextTrackPubDate(tracks, albumPubDate);
}

/**
 * pubDate for a track appended to the end of the list: one step older than the current
 * oldest track, so tracks added in order come out strictly descending with no extra work.
 * Falls back to the album's own pubDate for the first track, then to now.
 */
export function nextTrackPubDate(tracks: Track[], albumPubDate: string): string {
  const times = tracks.map(t => parseTime(t.pubDate)).filter((n): n is number => n !== null);

  if (times.length > 0) {
    return formatRFC822Date(new Date(Math.min(...times) - TRACK_DATE_STEP_MS));
  }

  const albumTime = parseTime(albumPubDate);
  return formatRFC822Date(new Date(albumTime ?? Date.now()));
}

/**
 * Reassign pubDates so they descend strictly down the list.
 *
 * The existing dates are preserved as a multiset — sorted descending and handed back out by
 * index — so an episodic feed's real publish dates survive a reorder instead of being
 * collapsed into one-minute steps. Ties and unparseable dates are spread by
 * TRACK_DATE_STEP_MS; a list with no usable dates at all is laddered from albumPubDate.
 *
 * Idempotent: input that already descends strictly comes back unchanged.
 */
export function resequenceTrackDates(tracks: Track[], albumPubDate: string): Track[] {
  if (tracks.length === 0) return tracks;

  const times = tracks
    .map(t => parseTime(t.pubDate))
    .filter((n): n is number => n !== null)
    .sort((a, b) => b - a);

  const anchor = times[0] ?? parseTime(albumPubDate) ?? Date.now();

  let previous = Infinity;
  return tracks.map((track, i) => {
    let time = times[i] ?? anchor - i * TRACK_DATE_STEP_MS;
    if (time >= previous) time = previous - TRACK_DATE_STEP_MS;
    previous = time;

    const pubDate = formatRFC822Date(new Date(time));
    return pubDate === track.pubDate ? track : { ...track, pubDate };
  });
}

export type TrackOrderIssue = 'reversed' | 'numbers' | 'dates';

/**
 * Detect a track list whose order won't survive the trip through a podcast app.
 *
 * 'reversed' — every track carries an episode number and they descend down the list, i.e. an
 *              imported newest-first feed where track 1 sits at the bottom.
 * 'numbers'  — music only: the numbers written as <podcast:episode> don't ascend strictly
 *              down the list, so apps that order by track number play another order.
 * 'dates'    — video only: pubDates don't descend strictly. Includes the all-identical case
 *              an import with no <pubDate> produces, since a tie leaves the order up to the app.
 */
export function trackOrderIssue(tracks: Track[], medium: string): TrackOrderIssue | null {
  if (tracks.length < 2) return null;

  const episodes: (number | undefined)[] = tracks.map(t => t.episode);
  const allNumbered = episodes.every(e => typeof e === 'number');
  const episodesDescend = episodes.every((episode, i) => {
    if (i === 0) return true;
    const previous = episodes[i - 1];
    return episode !== undefined && previous !== undefined && episode < previous;
  });
  if (allNumbered && episodesDescend) return 'reversed';

  if (ordersByTrackNumber(medium)) {
    const ascends = tracks.every((track, i) => i === 0 || writtenNumber(track) > writtenNumber(tracks[i - 1]));
    return ascends ? null : 'numbers';
  }

  const times = tracks.map(t => parseTime(t.pubDate));
  const descends = times.every((time, i) => {
    if (i === 0) return true;
    const previous = times[i - 1];
    return time !== null && previous !== null && time < previous;
  });

  return descends ? null : 'dates';
}
