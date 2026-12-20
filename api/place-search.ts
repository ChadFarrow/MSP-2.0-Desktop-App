import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyCors } from './_utils/cors.js';
import { checkRateLimit } from './_utils/rateLimiter.js';
import { readCapped } from './_utils/safeFetch.js';
import { getClientIp } from './_utils/urlSafety.js';
import { USER_AGENT } from './_utils/userAgent.js';
import {
  DEFAULT_PLACE_SEARCH_URL,
  normalizePlaceQuery,
  placeQueryProblem,
  placeSearchLanguage,
  placeSearchUrl,
  toPlaceMatches,
  type PlaceMatch,
} from './_utils/placeSearch.js';

/**
 * The Location field's Find button: look up a place name, once per press.
 *
 * GET /api/place-search?q=<place>&lang=<feed language>
 * → 200 { matches: PlaceMatch[] }   a bare address also carries its town
 * → 400 { error }                   no text, or too long
 * → 429 / 503 { error }             too many searches
 * → 502 { error }                   the search service failed
 *
 * The search runs on OpenStreetMap's Nominatim, whose usage policy caps all of
 * MSP's users together at one request a second and asks for caching; see
 * _utils/placeSearch.ts. So every answer is cached here (per warm lambda), and
 * calls to Nominatim are spaced at least SPACING_MS apart in one lambda. The
 * browser may keep an answer for an hour (`private`): a shared CDN copy would
 * carry the first caller's Access-Control-Allow-Origin, which breaks the
 * Desktop App when the web app asked first. Only the typed text and the language go out, with MSP's own
 * User-Agent; the user's IP address and headers never do.
 */

const RATE_LIMIT = { limit: 30, windowMs: 600_000 };
const RATE_LIMIT_PREFIX = 'place-search:';

const TIMEOUT_MS = 8_000;
/** Ten results are a few KB; a larger answer is not Nominatim's. */
const MAX_ANSWER_BYTES = 256 * 1024;
const CACHE_CONTROL = 'private, max-age=3600';
/** A little over Nominatim's one request a second. */
const SPACING_MS = 1_100;
/** A press that would wait longer than this gets a 503 instead. */
const MAX_WAIT_MS = 4_000;

const CACHE_TTL_MS = 24 * 3600_000;
const CACHE_MAX = 500;

const cache = new Map<string, { matches: PlaceMatch[]; at: number }>();
let nextSlot = 0;

/** Test-only: forget the cache and the spacing. */
export function __resetPlaceSearchForTests(): void {
  cache.clear();
  nextSlot = 0;
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (applyCors(req, res, { methods: 'GET, OPTIONS' })) {
    return;
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { q, lang } = req.query as { q?: unknown; lang?: unknown };
  const query = normalizePlaceQuery(typeof q === 'string' ? q : '');
  const problem = placeQueryProblem(query);
  if (problem) {
    return res.status(400).json({ error: problem });
  }
  const language = placeSearchLanguage(lang);
  const key = `${language.toLowerCase()}|${query.toLowerCase()}`;

  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    res.setHeader('Cache-Control', CACHE_CONTROL);
    return res.status(200).json({ matches: cached.matches });
  }

  const rate = checkRateLimit(`${RATE_LIMIT_PREFIX}${getClientIp(req)}`, RATE_LIMIT);
  if (!rate.allowed) {
    res.setHeader('Retry-After', Math.ceil(rate.retryAfterMs / 1000));
    return res.status(429).json({ error: 'Too many searches. Wait a few minutes and try again.' });
  }

  const now = Date.now();
  const delay = Math.max(0, nextSlot - now);
  if (delay > MAX_WAIT_MS) {
    res.setHeader('Retry-After', Math.ceil(delay / 1000));
    return res.status(503).json({ error: 'The place search is busy. Try again in a few seconds.' });
  }
  nextSlot = Math.max(now, nextSlot) + SPACING_MS;
  if (delay > 0) await wait(delay);

  const base = process.env.PLACE_SEARCH_URL?.trim() || DEFAULT_PLACE_SEARCH_URL;
  try {
    const upstream = await fetch(placeSearchUrl(base, query, language), {
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
    });
    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => {});
      return res.status(502).json({ error: 'The place search failed. Try again later.' });
    }
    const body = await readCapped(upstream, MAX_ANSWER_BYTES);
    if (body.truncated) {
      return res.status(502).json({ error: 'The place search failed. Try again later.' });
    }
    const parsed: unknown = JSON.parse(body.text);
    // Only a list is an answer: an error object must not sit in the cache.
    if (!Array.isArray(parsed)) {
      return res.status(502).json({ error: 'The place search failed. Try again later.' });
    }
    const matches = toPlaceMatches(parsed, query);
    if (cache.size >= CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, { matches, at: Date.now() });
    res.setHeader('Cache-Control', CACHE_CONTROL);
    return res.status(200).json({ matches });
  } catch {
    return res.status(502).json({ error: 'The place search failed. Try again later.' });
  }
}
