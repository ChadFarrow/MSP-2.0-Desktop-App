// The place search behind the Location field's Find button (/api/place-search).
//
// The search runs on OpenStreetMap's public Nominatim server, under its usage
// policy (https://operations.osmfoundation.org/policies/nominatim/): at most one
// request a second for all of MSP's users together, a User-Agent that names the
// app, results cached on our side, no search-as-you-type, attribution shown to
// the user (the editor does that), and the service switchable without a
// software update (PLACE_SEARCH_URL). Chad chose this service knowingly
// (2026-12-20); a change of provider changes this file and the env var only.
//
// Addresses and buildings are allowed (Chad, 2026-12-20: "Address -> exact
// place", for a studio or a venue). The policy asks apps not to send personal
// data, so a typed home address reaching Nominatim is a known, accepted cost.
// A bare address (a house number on a street, no name) is likely a home: its
// match carries the town as well, and the editor offers "Use the town only"
// first. That choice writes a point to 1 decimal (about 11 km), never the
// house's own point to 2 decimals: in a rural place a 1 km cell can hold only
// a few buildings. A named place (a studio, a venue, Graceland) writes its
// exact point. Typed addresses also reach Vercel's request log and the
// per-lambda cache (24 h), as every query does.
//
// src/utils/location.ts mirrors placeQueryProblem() and the PlaceMatch shape:
// api/ cannot import from src/.

/** Nominatim's search endpoint. PLACE_SEARCH_URL replaces it without a code change. */
export const DEFAULT_PLACE_SEARCH_URL = 'https://nominatim.openstreetmap.org/search';

export const MAX_PLACE_QUERY = 100;

/** The most matches the editor shows. */
export const MAX_PLACE_MATCHES = 6;

/** One place the user can pick. The editor writes name, geo, osm and country. */
export interface PlaceMatch {
  /** What the pick list shows, without the country: "Essex, England". */
  label: string;
  /** The country's name, shown apart so the user sees it clearly. */
  countryName: string;
  /** The place name a pick writes: the town for a postcode, else the place's own name. */
  name: string;
  /** RFC 5870 geo URI. */
  geo: string;
  /** OSM type initial + id ("R62162"). Absent for a postcode, which has none of a town. */
  osm?: string;
  /** ISO 3166-1 alpha-2, upper case. */
  country?: string;
  /** True when the match is a postcode (a US zip code, say). */
  postcode?: boolean;
  /**
   * Set when the match is a bare address (no name): likely a home. The town it
   * is in, with the house's point to 1 decimal (about 11 km), for "Use the
   * town only".
   */
  town?: { name: string; geo: string };
}

/** Why a search for this text is refused, or null when it may go out. */
export function placeQueryProblem(query: string): string | null {
  const text = query.trim();
  if (text.length < 2) return 'Type a place name first, such as a city.';
  if (text.length > MAX_PLACE_QUERY) return `Type at most ${MAX_PLACE_QUERY} characters.`;
  return null;
}

/** One trimmed line, so "Essex,  UK" and "essex, uk" share a cache entry. */
export function normalizePlaceQuery(query: string): string {
  return query.replace(/\s+/g, ' ').trim();
}

/**
 * Building types that are homes, or look like them (Nominatim `type` of a
 * `building` or `place` result). A result of one of these with no name, or any
 * result with a house number and no name, is a bare address.
 */
const HOME_TYPES = new Set([
  'house', 'residential', 'apartments', 'detached', 'semidetached_house', 'terrace',
  'bungalow', 'dormitory', 'farm', 'houseboat', 'static_caravan', 'cabin', 'hut', 'yes',
]);

/** A US zip code typed alone: "37203" or "37203-1234". */
const US_ZIP_RE = /^\d{5}(-\d{4})?$/;

export interface NominatimResult {
  osm_type?: string | null;
  osm_id?: number | string | null;
  lat?: string;
  lon?: string;
  name?: string;
  display_name?: string;
  category?: string;
  type?: string;
  addresstype?: string;
  address?: Record<string, string | undefined>;
}

const round = (value: string | undefined, decimals: number): string => {
  const n = Number(value);
  if (value === undefined || value === '' || !Number.isFinite(n)) return '';
  const factor = 10 ** decimals;
  return String(Math.round(n * factor) / factor);
};

/** "Nashville, Tennessee" for a postcode's address; '' when it names no area. */
function townOf(address: Record<string, string | undefined>): string {
  const town = address.city || address.town || address.village || address.hamlet || address.municipality || address.suburb;
  const area = address.state || address.province || address.region || address.county;
  const parts = [town, area && area !== town ? area : undefined].filter(Boolean) as string[];
  if (parts.length === 0 && address.country) parts.push(address.country);
  return parts.join(', ');
}

/**
 * True for a result that is a bare address: a house number or a home building,
 * with no name. A street counts too when the typed text starts with a house
 * number ("12 Elm Street"): OSM had no such number, so Nominatim gave the
 * street, which is still the artist's home street. "Route 66" is not one.
 */
function isBareAddress(result: NominatimResult, query: string): boolean {
  if (result.category === 'highway' && /^\s*\d+[a-z]?\s+\S/i.test(query)) return true;
  if (result.name?.trim()) return false;
  if (result.address?.house_number) return true;
  return (result.category === 'building' || result.category === 'place') && HOME_TYPES.has(result.type ?? '');
}

/**
 * One Nominatim result as a match, or null when it lacks a point or a name. A
 * postcode match writes its town as the name, no OSM ID (a postcode has none
 * of the town's), and its point to 2 decimals (about 1 km). A bare address
 * keeps its exact point and also carries its town, for "Use the town only".
 * `query` is the typed text (see isBareAddress).
 */
export function toPlaceMatch(result: NominatimResult, query = ''): PlaceMatch | null {
  const postcode = result.addresstype === 'postcode';
  const lat = round(result.lat, postcode ? 2 : 7);
  const lon = round(result.lon, postcode ? 2 : 7);
  if (!lat || !lon) return null;

  const address = result.address ?? {};
  const countryName = address.country ?? '';
  const country = (address.country_code ?? '').toUpperCase();
  const parts = (result.display_name ?? '').split(',').map(p => p.trim()).filter(Boolean);
  if (countryName && parts.length > 1 && parts[parts.length - 1] === countryName) parts.pop();
  const label = parts.join(', ');

  let name: string;
  let osm: string | undefined;
  let town: PlaceMatch['town'];
  if (postcode) {
    name = townOf(address);
    if (!name) return null;
  } else {
    const bare = isBareAddress(result, query);
    const street = [address.house_number, address.road].filter(Boolean).join(' ');
    name = result.name?.trim() || (bare && street ? street : parts[0] || '');
    const initial = (result.osm_type ?? '').charAt(0).toUpperCase();
    const id = String(result.osm_id ?? '');
    if (/^[NWR]$/.test(initial) && /^\d+$/.test(id)) osm = `${initial}${id}`;
    const townName = bare ? townOf(address) : '';
    if (townName) town = { name: townName, geo: `geo:${round(result.lat, 1)},${round(result.lon, 1)}` };
  }
  if (!name || !label) return null;

  return {
    label,
    countryName,
    name,
    geo: `geo:${lat},${lon}`,
    ...(osm ? { osm } : {}),
    ...(/^[A-Z]{2}$/.test(country) ? { country } : {}),
    ...(postcode ? { postcode: true } : {}),
    ...(town ? { town } : {}),
  };
}

/**
 * The matches of one Nominatim answer: no repeat, at most MAX_PLACE_MATCHES.
 * For a US zip code typed alone, the US matches come first (Chad, 2026-12-20):
 * Nominatim gives no such order, and the same digits are a postcode in other
 * countries too, which stay in the list below.
 */
export function toPlaceMatches(data: unknown, query = ''): PlaceMatch[] {
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  let matches: PlaceMatch[] = [];
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const match = toPlaceMatch(item as NominatimResult, query);
    if (!match) continue;
    const key = match.osm ?? `${match.label}|${match.geo}`;
    if (seen.has(key)) continue;
    seen.add(key);
    matches.push(match);
  }
  if (US_ZIP_RE.test(query.trim())) {
    matches = [...matches.filter(m => m.country === 'US'), ...matches.filter(m => m.country !== 'US')];
  }
  return matches.slice(0, MAX_PLACE_MATCHES);
}

/** The upstream URL for one search. */
export function placeSearchUrl(base: string, query: string, language: string): string {
  const url = new URL(base);
  url.searchParams.set('q', query);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('addressdetails', '1');
  // More than we show: repeats are dropped after.
  url.searchParams.set('limit', '10');
  url.searchParams.set('accept-language', language);
  return url.toString();
}

/** A BCP 47 tag as the feed's <language> holds it ("en", "en-us"), else 'en'. */
export function placeSearchLanguage(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  return /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}$/i.test(value) ? value : 'en';
}
