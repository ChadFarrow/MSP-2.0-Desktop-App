import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyCors } from './_utils/cors.js';
import { checkRateLimit } from './_utils/rateLimiter.js';
import { safeFetchFollow } from './_utils/safeFetch.js';
import { getClientIp } from './_utils/urlSafety.js';
import { USER_AGENT } from './_utils/userAgent.js';

/**
 * How big is the media file at this URL? For the editor, when the browser can't
 * read it: a host that sends no CORS headers (Bandzoogle), or an http:// file.
 *
 * GET /api/media-size?url=<encoded>
 * → 200 { bytes: number | null, type: string | null }
 *
 * Like /api/verify-feed-url this fetches any URL the user gives, and may because
 * nothing it fetches reaches the caller: only the total size and the media type.
 * DO NOT make it return content, a status, a final URL or another header. Every
 * failure looks the same (`bytes: null`), so it says nothing about what is there.
 *
 * It asks for one byte (`Range: bytes=0-0`) with GET, not HEAD: a signed S3 link
 * is signed for GET and answers HEAD with 403. A 206 states the total in
 * Content-Range; a host that ignores the range answers 200 with Content-Length.
 * The body is cancelled unread either way.
 */

const RATE_LIMIT = { limit: 120, windowMs: 3600_000 };
// The limiter is keyed by a plain string shared across endpoints, so namespace it.
const RATE_LIMIT_PREFIX = 'media-size:';

/** Under Vercel's default function budget, redirects included. */
const TIMEOUT_MS = 8_000;
const MAX_URL_LENGTH = 2048;

/** Fixed. The client's own headers are never forwarded upstream. */
const OUTBOUND_HEADERS = {
  Accept: '*/*',
  // With a Range, fetch asks for `Accept-Encoding: identity` by itself.
  Range: 'bytes=0-0',
  'User-Agent': USER_AGENT
};

// The types hosts give a media file they don't recognize. Anything else that is
// not audio or video (an HTML login or error page, JSON) is not the file.
const DOWNLOAD_TYPES = new Set([
  'application/octet-stream',
  'binary/octet-stream',
  'application/x-download',
  'application/force-download',
  'application/ogg',
  'application/mp4',
  'application/flac',
  'application/x-flac'
]);

interface MediaSize {
  bytes: number | null;
  type: string | null;
}

const UNKNOWN: MediaSize = { bytes: null, type: null };

/** The bare media type; null when there is none or it isn't one. */
function mediaType(header: string | null): string | null {
  const type = header?.split(';')[0].trim().toLowerCase() ?? '';
  return type.length <= 100 && /^[a-z]+\/[a-z0-9.+-]+$/.test(type) ? type : null;
}

function wholeNumber(text: string | undefined | null): number | null {
  if (!text || !/^\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : null;
}

/** The file's size as the response's headers state it. Reads no body. */
export function readMediaSize(response: Pick<Response, 'status' | 'headers'>): MediaSize {
  const { status, headers } = response;
  if (status !== 200 && status !== 206) return UNKNOWN;

  const header = headers.get('content-type');
  const type = mediaType(header);
  if (header && (!type || !(/^(audio|video)\//.test(type) || DOWNLOAD_TYPES.has(type)))) return UNKNOWN;

  // A compressed body's length is not the size of the file.
  const encoding = headers.get('content-encoding')?.trim().toLowerCase();
  if (encoding && encoding !== 'identity') return UNKNOWN;

  const bytes = status === 206
    ? wholeNumber(headers.get('content-range')?.match(/^bytes \d+-\d+\/(\d+)$/i)?.[1])
    : wholeNumber(headers.get('content-length'));
  return bytes === null ? UNKNOWN : { bytes, type };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (applyCors(req, res, { methods: 'GET, OPTIONS' })) {
    return;
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { url: rawUrl } = req.query as { url?: string };
  const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!url) {
    return res.status(400).json({ error: 'Missing url parameter' });
  }

  let parsed: URL | null = null;
  try {
    parsed = new URL(url);
  } catch { /* refused below */ }
  // Node's fetch turns https://user:pass@host into an Authorization header.
  if (!parsed || url.length > MAX_URL_LENGTH || !/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) {
    return res.status(400).json({ error: 'Invalid URL' });
  }

  const rate = checkRateLimit(`${RATE_LIMIT_PREFIX}${getClientIp(req)}`, RATE_LIMIT);
  if (!rate.allowed) {
    res.setHeader('Retry-After', Math.ceil(rate.retryAfterMs / 1000));
    return res.status(429).json({ error: 'Too many requests. Try again later.' });
  }

  // "Check again" must ask the host again.
  res.setHeader('Cache-Control', 'no-store');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const result = await safeFetchFollow(url, { signal: controller.signal, headers: OUTBOUND_HEADERS });
    if (!result.ok) return res.status(200).json(UNKNOWN);
    const size = readMediaSize(result.response);
    // cancel(), not a drain: a host that ignored the range is sending the whole file.
    await result.response.body?.cancel().catch(() => {});
    return res.status(200).json(size);
  } catch {
    return res.status(200).json(UNKNOWN);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
