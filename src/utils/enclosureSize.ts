// The file size of a track's main file (<enclosure length>): which file it
// belongs to, and whether it is a guess. Pure, so it runs under unit tests in node.
import type { Track, TrackEnclosure } from '../types/feed';
import { ESTIMATED_BYTES_PER_SECOND, FALLBACK_MEDIA_BYTES, getAudioMimeType, hhmmssToSeconds, isKnownAudioFormat } from './audioUtils';

/**
 * What changes when the user edits a track's media URL (each keystroke is one
 * call). A size belongs to one file, so a new URL drops it, and the caller
 * measures the new file on paste or blur. The old file is kept in
 * `originalEnclosure`, so an edit that returns to the old URL (type a character,
 * delete it) gets its size and type back.
 */
export function enclosureUrlChange(track: Track, url: string, type: string): Partial<Track> {
  // Only the spaces around it changed: the file is the same.
  if ((track.enclosureUrl ?? '').trim() === url.trim()) {
    return { enclosureUrl: url, ...(url ? { enclosureType: type } : {}) };
  }

  const original: TrackEnclosure = track.originalEnclosure ?? {
    enclosureUrl: track.enclosureUrl ?? '',
    enclosureLength: track.enclosureLength,
    enclosureType: track.enclosureType,
    enclosureLengthGuess: track.enclosureLengthGuess
  };
  if (url.trim() && original.enclosureUrl.trim() === url.trim()) {
    return { ...original, enclosureUrl: url, originalEnclosure: undefined };
  }

  return {
    enclosureUrl: url,
    ...(url ? { enclosureType: type } : {}),
    enclosureLength: '',
    enclosureLengthGuess: undefined,
    originalEnclosure: original
  };
}

/** What a lookup found out about the file at a URL. */
export interface MeasuredEnclosure {
  duration?: string;
  size?: { bytes: number; guess: boolean };
}

/**
 * What a lookup that landed late changes, or null for nothing. The lookup takes
 * up to 20 s, so the URL may be another by now. A guess never replaces a size
 * that came from a measurement or from the feed.
 */
export function withEnclosureMeasured(track: Track, url: string, found: MeasuredEnclosure): Partial<Track> | null {
  if ((track.enclosureUrl ?? '').trim() !== url.trim()) return null;
  const patch: Partial<Track> = {};

  if (found.duration && found.duration !== track.duration) patch.duration = found.duration;

  if (found.size) {
    const length = String(found.size.bytes);
    const { guess } = found.size;
    if (!guess || !track.enclosureLength || track.enclosureLengthGuess) {
      if (length !== track.enclosureLength) patch.enclosureLength = length;
      if (guess !== track.enclosureLengthGuess) patch.enclosureLengthGuess = guess;
      if (track.originalEnclosure) patch.originalEnclosure = undefined;
    }
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

// The size MSP guesses for this duration. A duration is whole seconds in a feed
// and the guess came from the exact one, so allow half a second either way.
function matchesGuess(track: Track): boolean {
  const length = Number(track.enclosureLength);
  if (!length) return false;
  if (length === FALLBACK_MEDIA_BYTES) return true;
  const seconds = hhmmssToSeconds(track.duration);
  return seconds !== null && Math.abs(length - seconds * ESTIMATED_BYTES_PER_SECOND) <= ESTIMATED_BYTES_PER_SECOND / 2;
}

const LOSSLESS_RE = /^audio\/(x-)?(flac|wav|wave|aiff)$|^audio\/vnd\.wave$/i;

/**
 * True when the size is a guess for sure: MSP marked it, or a feed that MSP
 * wrote earlier states exactly what MSP guesses for that duration. The second
 * only counts for lossless audio and video, because a real 128 kbps MP3 has that
 * size too. A measured size is never a guess.
 */
export function isGuessedSize(track: Track): boolean {
  if (track.enclosureLengthGuess !== undefined) return track.enclosureLengthGuess && !!track.enclosureLength;
  if (!matchesGuess(track)) return false;
  if (Number(track.enclosureLength) === FALLBACK_MEDIA_BYTES) return true;
  const url = track.enclosureUrl ?? '';
  return /^video\//i.test(track.enclosureType ?? '')
    || LOSSLESS_RE.test(track.enclosureType ?? '')
    || (isKnownAudioFormat(url) && LOSSLESS_RE.test(getAudioMimeType(url)));
}

/** A 128 kbps podcast can have thousands of tracks whose real size looks like a guess. Same limit as the link check. */
export const OPENED_GUESS_LIMIT = 100;

/**
 * The tracks of a feed just opened whose file to measure: every one with no
 * size, and the first OPENED_GUESS_LIMIT whose stated size may be MSP's guess.
 * A wrong guess in a published feed is corrected when its host can be read.
 */
export function tracksToMeasure(tracks: Track[]): Track[] {
  let guesses = 0;
  return tracks.filter(track => {
    if (!/^https?:\/\//i.test(track.enclosureUrl?.trim() ?? '')) return false;
    if (!track.enclosureLength) return true;
    return (track.enclosureLengthGuess ?? matchesGuess(track)) && guesses++ < OPENED_GUESS_LIMIT;
  });
}

/** "3.4 MB", for the note about a guess. */
export function formatMegabytes(bytes: string): string {
  return `${(Number(bytes) / 1_000_000).toFixed(1)} MB`;
}
