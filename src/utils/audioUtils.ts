// Audio and duration utilities
import { fetchMediaSize } from './mediaSizeApi';
import { getVideoDuration, isVideoUrl } from './videoUtils';

const AUDIO_MIME_BY_EXTENSION: ReadonlyArray<readonly [string, string]> = [
  ['.mp3', 'audio/mpeg'],
  ['.m4a', 'audio/x-m4a'],
  ['.m4b', 'audio/mp4'],
  ['.aac', 'audio/aac'],
  ['.flac', 'audio/flac'],
  ['.wav', 'audio/wav'],
  ['.opus', 'audio/opus'],
  ['.oga', 'audio/ogg'],
  ['.ogg', 'audio/ogg'],
  ['.aiff', 'audio/aiff'],
  ['.aif', 'audio/aiff'],
  ['.wma', 'audio/x-ms-wma'],
];

function matchAudioExtension(url: string): string | null {
  const lower = url.toLowerCase().split('?')[0].split('#')[0];
  for (const [ext, mime] of AUDIO_MIME_BY_EXTENSION) {
    if (lower.endsWith(ext)) return mime;
  }
  return null;
}

/**
 * Every type getAudioMimeType() can produce, once, in table order (MP3 first),
 * labelled by its extensions and the type itself ("M4B (audio/mp4)"), so a
 * type that serves several extensions isn't read as one of them only — for a
 * file-type dropdown that must offer whatever a URL sets. Built from the table
 * so the two can't drift apart.
 */
export const AUDIO_FILE_TYPES: ReadonlyArray<{ value: string; label: string }> = (() => {
  const extensions = new Map<string, string[]>();
  for (const [ext, mime] of AUDIO_MIME_BY_EXTENSION) {
    extensions.set(mime, [...(extensions.get(mime) ?? []), ext.slice(1).toUpperCase()]);
  }
  return [...extensions].map(([value, exts]) => ({ value, label: `${exts.join(' / ')} (${value})` }));
})();

/** The extensions isKnownAudioFormat() accepts, for a warning ("mp3, m4a, ..."). */
export const AUDIO_EXTENSION_LIST = AUDIO_MIME_BY_EXTENSION.map(([ext]) => ext.slice(1)).join(', ');

/**
 * Detect audio MIME type from URL extension. Falls back to audio/mpeg.
 */
export function getAudioMimeType(url: string): string {
  return matchAudioExtension(url) ?? 'audio/mpeg';
}

/**
 * True when the URL ends with a recognized audio extension (AUDIO_EXTENSION_LIST).
 */
export function isKnownAudioFormat(url: string): boolean {
  return matchAudioExtension(url) !== null;
}

/**
 * Get MP3 duration from URL using Audio API (works without CORS)
 */
export function getAudioDuration(url: string): Promise<number | null> {
  return new Promise((resolve) => {
    let resolved = false;
    const audio = new Audio();
    audio.preload = 'metadata';

    const done = (duration: number | null) => {
      if (resolved) return;
      resolved = true;
      audio.src = '';
      resolve(duration);
    };

    audio.onloadedmetadata = () => {
      const duration = audio.duration;
      done(isFinite(duration) && duration > 0 ? duration : null);
    };

    audio.onerror = () => {
      done(null);
    };

    // Timeout after 10 seconds
    setTimeout(() => {
      done(null);
    }, 10000);

    audio.src = url;
  });
}

/**
 * Smallest byte count we'll believe for a real audio/video file. Anything under this
 * is a placeholder from some generator rather than a measurement — MSP itself used to
 * write a literal `33` for every track — so it's treated as "unknown" on import.
 */
export const MIN_PLAUSIBLE_MEDIA_BYTES = 1024;

/** Bytes per second of a 128 kbps encode, used to estimate an unmeasurable file. */
export const ESTIMATED_BYTES_PER_SECOND = 16000;

/** Last-resort enclosure size (~5 MB) when neither the host nor a duration will tell us. */
export const FALLBACK_MEDIA_BYTES = 5_000_000;

/**
 * Read a media file's real byte size with a HEAD request.
 *
 * `Content-Length` is a CORS-safelisted response header, so this works on any host
 * that sends `Access-Control-Allow-Origin` — the host does NOT need to list it in
 * `Access-Control-Expose-Headers`. Hosts that send no CORS headers fail the fetch.
 * Like getAudioDuration and detectImageMetadata this never rejects; it resolves null
 * so callers can fall back.
 */
export async function detectMediaSize(url: string, timeoutMs = 10000): Promise<number | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { method: 'HEAD', signal: controller.signal });
    if (!response.ok) return null;
    const header = response.headers.get('content-length');
    if (!header) return null;
    const bytes = parseInt(header, 10);
    return Number.isFinite(bytes) && bytes >= MIN_PLAUSIBLE_MEDIA_BYTES ? bytes : null;
  } catch {
    return null; // CORS-blocked, offline, or timed out — caller estimates instead
  } finally {
    clearTimeout(timer);
  }
}

// Paste then blur measures the same URL twice, and so do two tracks with one
// file; they share one lookup.
const measuring = new Map<string, Promise<number | null>>();

/**
 * A media file's real byte size, or null when nobody can read it: first the
 * browser's own HEAD request, then MSP's server (api/media-size.ts), which needs
 * no CORS headers. Never rejects.
 */
export function measureMediaSize(url: string): Promise<number | null> {
  const key = url.trim();
  let measurement = measuring.get(key);
  if (!measurement) {
    measurement = (async () => {
      const bytes = (await detectMediaSize(key)) ?? (await fetchMediaSize(key));
      return bytes !== null && bytes >= MIN_PLAUSIBLE_MEDIA_BYTES ? bytes : null;
    })().finally(() => measuring.delete(key));
    measuring.set(key, measurement);
  }
  return measurement;
}

/** An enclosure size, and whether MSP made it up because nobody could read the real one. */
export interface MediaSize {
  bytes: number;
  guess: boolean;
}

/**
 * Best-effort enclosure size. The measured size when there is one; else a guess
 * from the duration, else a generic value. Always a number because RSS requires
 * the enclosure `length` attribute.
 */
export async function resolveMediaSize(url: string, durationSeconds?: number | null): Promise<MediaSize> {
  const measured = await measureMediaSize(url);
  if (measured !== null) return { bytes: measured, guess: false };
  if (durationSeconds && durationSeconds > 0) {
    return { bytes: Math.round(durationSeconds * ESTIMATED_BYTES_PER_SECOND), guess: true };
  }
  return { bytes: FALLBACK_MEDIA_BYTES, guess: true };
}

/**
 * Parse an HH:MM:SS (or MM:SS / SS) duration back into seconds. Returns null when the
 * value is empty or unparseable.
 */
export function hhmmssToSeconds(value: string | undefined): number | null {
  if (!value) return null;
  const parts = value.split(':').map(p => parseInt(p, 10));
  if (parts.some(p => !Number.isFinite(p))) return null;
  const seconds = parts.reduce((total, part) => total * 60 + part, 0);
  return seconds > 0 ? seconds : null;
}

/**
 * Convert seconds to HH:MM:SS format
 */
export function secondsToHHMMSS(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = Math.round(totalSeconds % 60);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Format duration input to HH:MM:SS, handling various input formats
 */
export function formatDuration(input: string): string {
  const cleaned = input.replace(/[^\d:]/g, '');
  const parts = cleaned.split(':').map(p => parseInt(p) || 0);

  let hours = 0, minutes = 0, seconds = 0;

  if (parts.length === 1) {
    seconds = parts[0];
  } else if (parts.length === 2) {
    minutes = parts[0];
    seconds = parts[1];
  } else if (parts.length >= 3) {
    hours = parts[0];
    minutes = parts[1];
    seconds = parts[2];
  }

  if (seconds >= 60) {
    minutes += Math.floor(seconds / 60);
    seconds = seconds % 60;
  }
  if (minutes >= 60) {
    hours += Math.floor(minutes / 60);
    minutes = minutes % 60;
  }

  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Get media duration - detects URL type and calls appropriate function
 */
export function getMediaDuration(url: string): Promise<number | null> {
  if (isVideoUrl(url)) {
    return getVideoDuration(url);
  }
  return getAudioDuration(url);
}
