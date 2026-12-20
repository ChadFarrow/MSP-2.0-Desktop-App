// <podcast:location> rules and the place lookup behind the Find button.
//
// Spec: podcast-namespace docs/tags/location.md (revised 2025) and its
// implementation guide, docs/examples/location/location.md. MSP edits channel
// level locations only; item level ones round-trip through the passthrough.
// The lookup goes through MSP's /api/place-search, never straight to
// OpenStreetMap: see api/_utils/placeSearch.ts for its usage rules.
import type { PodcastLocation } from '../types/feed';
import { apiFetch } from './api';

/** Aggregators may truncate a longer node value. */
export const MAX_LOCATION_TEXT = 128;

/**
 * The main field writes rel="creator": where the artist is based or the music
 * was made. The spec's default is "subject" (for legacy reasons), so a tag with
 * no rel is a place the music is about; the second field writes that one.
 */
export const CREATOR_REL = 'creator';
export const SUBJECT_REL = 'subject';

// RFC 5870: geo:lat,lon with an optional altitude and ;params (u=, crs=).
const GEO_URI_RE = /^geo:-?\d+(\.\d+)?,-?\d+(\.\d+)?(,-?\d+(\.\d+)?)?(;[a-z0-9-]+=[^;\s]+)*$/i;
// Type initial (Node, Way, Relation) + id, with an optional #revision.
const OSM_RE = /^[NWR]\d+(#\d+)?$/;
const COUNTRY_RE = /^[A-Z]{2}$/;

/**
 * The locations a feed holds, safe to read. A damaged localStorage draft can
 * hold anything under `locations`; the generator and the editor read through
 * this so neither throws on it.
 */
export function locationList(locations: unknown): PodcastLocation[] {
  if (!Array.isArray(locations)) return [];
  return locations.filter(
    (loc): loc is PodcastLocation =>
      typeof loc === 'object' && loc !== null && !Array.isArray(loc) && typeof (loc as PodcastLocation).text === 'string'
  );
}

/** Problems with one location, as plain sentences (Feed check). Empty when fine. */
export function locationProblems(loc: PodcastLocation): string[] {
  const problems: string[] = [];
  const text = loc.text.trim();
  if (!text) {
    problems.push('It has no place name, so MSP leaves it out of the feed. Type a place name or remove it.');
    return problems;
  }
  if (text.length > MAX_LOCATION_TEXT) {
    problems.push(`The place name is ${text.length} characters. Apps may cut it after ${MAX_LOCATION_TEXT}; make it shorter.`);
  }
  const geo = loc.geo?.trim();
  if (geo && !GEO_URI_RE.test(geo)) {
    problems.push(`The coordinates "${geo}" are not a geo URI. Use the form geo:30.2672,-97.7431, or press Find to fill them in.`);
  }
  const osm = loc.osm?.trim();
  if (osm && !OSM_RE.test(osm)) {
    problems.push(`The OpenStreetMap ID "${osm}" is not valid. It is N, W or R followed by digits (e.g. R113314).`);
  }
  const country = loc.country?.trim();
  if (country && !COUNTRY_RE.test(country)) {
    problems.push(`The country "${country}" is not a two-letter code. Use an ISO 3166-1 code in capitals, such as US or GB.`);
  }
  return problems;
}

/**
 * One place the user can pick, as /api/place-search returns it. Mirrors
 * PlaceMatch in api/_utils/placeSearch.ts (api/ cannot import from src/).
 */
export interface PlaceMatch {
  /** What the pick list shows, without the country: "Essex, England". */
  label: string;
  /** The country's name, shown apart so the user sees it clearly. */
  countryName: string;
  /** The place name a pick writes: the town for a postcode. */
  name: string;
  geo: string;
  /** Absent for a postcode. */
  osm?: string;
  country?: string;
  postcode?: boolean;
  /** Set for a bare address (likely a home): its town, with a point to 1 decimal. */
  town?: { name: string; geo: string };
}

/**
 * Why Find refuses this text before any request, or null. Mirrors
 * placeQueryProblem() in api/_utils/placeSearch.ts. An address is allowed
 * (Chad, 2026-12-20): a bare one offers "Use the town only" after the pick.
 */
export function placeQueryProblem(query: string): string | null {
  const text = query.trim();
  if (text.length < 2) return 'Type a place name first, such as a city.';
  if (text.length > 100) return 'Type at most 100 characters.';
  return null;
}

/**
 * Apply a picked place. The name the user typed stays (it is the display
 * value, and may be a nickname such as "Gitmo Nation"), but a postcode gives
 * way to its town: "37203" becomes "Nashville, Tennessee". `townOnly` (a bare
 * address, "Use the town only") writes the town: its name, a point to 1
 * decimal (about 11 km), the country, no OSM ID, and nothing of the street. The
 * map details are all replaced, so none of an earlier pick is left.
 */
export function applyPlace(loc: PodcastLocation, place: PlaceMatch, townOnly = false): PodcastLocation {
  const rel = loc.rel !== undefined ? { rel: loc.rel } : {};
  const country = place.country ? { country: place.country } : {};
  if (townOnly && place.town) {
    return { ...rel, text: place.town.name, geo: place.town.geo, ...country };
  }
  return {
    ...rel,
    text: place.postcode || !loc.text.trim() ? place.name : loc.text.trim(),
    geo: place.geo,
    ...(place.osm ? { osm: place.osm } : {}),
    ...country,
  };
}

/**
 * A new place name typed by the user. The map details belonged to the old
 * name, so they go: a point must never name a place the text no longer says.
 * `rel` stays as it was (absent on an imported tag means "subject").
 */
export function withText(loc: PodcastLocation | undefined, text: string, defaultRel: string): PodcastLocation {
  const rel = loc ? loc.rel : defaultRel;
  return { text, ...(rel !== undefined ? { rel } : {}) };
}

/** The OpenStreetMap page for a location: its OSM object, else its point. */
export function mapLink(loc: PodcastLocation): string | null {
  const osm = loc.osm?.match(/^([NWR])(\d+)/);
  if (osm) return `https://www.openstreetmap.org/${{ N: 'node', W: 'way', R: 'relation' }[osm[1] as 'N' | 'W' | 'R']}/${osm[2]}`;
  const geo = loc.geo?.match(/^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/i);
  if (geo) return `https://www.openstreetmap.org/?mlat=${geo[1]}&mlon=${geo[2]}#map=11/${geo[1]}/${geo[2]}`;
  return null;
}

/**
 * Look up a place name through MSP's own /api/place-search (which asks
 * OpenStreetMap, caches the answer and keeps to its usage policy). The editor
 * calls this once per press of Find, never per keystroke. Only the typed text
 * and the feed's language leave the browser. Rejects with a message to show.
 */
export async function searchPlaces(query: string, language: string, signal?: AbortSignal): Promise<PlaceMatch[]> {
  const params = new URLSearchParams({ q: query.replace(/\s+/g, ' ').trim() });
  if (language) params.set('lang', language);
  let response: Response;
  try {
    response = await apiFetch(`/api/place-search?${params.toString()}`, { signal, headers: { Accept: 'application/json' } });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new Error("Couldn't reach the place search. Check your connection and try again.");
  }
  const data: unknown = await response.json().catch(() => null);
  const body = data && typeof data === 'object' ? (data as { matches?: unknown; error?: unknown }) : {};
  if (!response.ok) {
    throw new Error(typeof body.error === 'string' ? body.error : 'The place search failed. Try again later.');
  }
  return Array.isArray(body.matches) ? (body.matches as PlaceMatch[]) : [];
}
