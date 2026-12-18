import { apiFetch } from './api';

/** Longer than the endpoint's own deadline (TIMEOUT_MS in api/media-size.ts). */
const TIMEOUT_MS = 12_000;
/** How long to stop asking when the refusal does not say. */
const DEFAULT_PAUSE_MS = 60_000;

let pausedUntil = 0;

/**
 * Ask MSP's server for the size of a media file the browser can't read itself
 * (a host without CORS headers, an http:// file). Never rejects; null when the
 * server does not know either. After a 429 it stops asking until the server
 * said to come back, so a feed with many tracks does not send one refused
 * request per track.
 */
export async function fetchMediaSize(url: string): Promise<number | null> {
  if (!isWorthAsking(url) || Date.now() < pausedUntil) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await apiFetch(`/api/media-size?url=${encodeURIComponent(url)}`, { signal: controller.signal });
    if (response.status === 429) {
      const seconds = Number(response.headers.get('retry-after'));
      pausedUntil = Date.now() + (seconds > 0 ? seconds * 1000 : DEFAULT_PAUSE_MS);
      return null;
    }
    if (!response.ok) return null;
    const { bytes } = await response.json() as { bytes?: unknown };
    return typeof bytes === 'number' && Number.isSafeInteger(bytes) ? bytes : null;
  } catch {
    return null; // offline, timed out, or a dev server with no such route
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Leaves out what the server refuses anyway: a name and password, which must not
 * end up in its request log, and a host with no dot, such as a URL half typed.
 */
function isWorthAsking(url: string): boolean {
  try {
    const { protocol, hostname, username, password } = new URL(url);
    return ['https:', 'http:'].includes(protocol) && hostname.includes('.') && !username && !password;
  } catch {
    return false;
  }
}

/** Test-only. */
export function __resetMediaSizeApiForTests(): void {
  pausedUntil = 0;
}
