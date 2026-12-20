import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { USER_AGENT } from './_utils/userAgent';
import { __resetRateLimiterForTests } from './_utils/rateLimiter';
import { toPlaceMatch, toPlaceMatches, placeSearchUrl, placeSearchLanguage, DEFAULT_PLACE_SEARCH_URL } from './_utils/placeSearch';
import handler, { __resetPlaceSearchForTests } from './place-search';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

// Trimmed real Nominatim answers (format=jsonv2, addressdetails=1), 2026-12-20.
const ESSEX = {
  osm_type: 'relation', osm_id: 62162, lat: '51.7704679', lon: '0.4646698', name: 'Essex', addresstype: 'county',
  display_name: 'Essex, England, United Kingdom',
  address: { county: 'Essex', state: 'England', country: 'United Kingdom', country_code: 'gb' },
};
const ZIP_NASHVILLE = {
  osm_type: null, osm_id: null, lat: '36.1563491', lon: '-86.7872138', name: '37203', addresstype: 'postcode',
  display_name: '37203, Nashville, Davidson County, Middle Tennessee, Tennessee, United States',
  address: { postcode: '37203', city: 'Nashville', county: 'Davidson County', region: 'Middle Tennessee', state: 'Tennessee', country: 'United States', country_code: 'us' },
};
const ZIP_UKRAINE = {
  osm_type: null, osm_id: null, lat: '50.36', lon: '33.26', name: '37203', addresstype: 'postcode',
  display_name: '37203, Lokhvytsia, Myrhorod Raion, Poltava Oblast, Ukraine',
  address: { postcode: '37203', municipality: 'Lokhvytsia', district: 'Myrhorod Raion', state: 'Poltava Oblast', country: 'Ukraine', country_code: 'ua' },
};
const ZIP_SEOUL = {
  osm_type: null, osm_id: null, lat: '37.63', lon: '127.02', name: '01002', addresstype: 'postcode',
  display_name: '01002, Gangbuk-gu, Seoul, South Korea',
  address: { postcode: '01002', borough: 'Gangbuk-gu', city: 'Seoul', country: 'South Korea', country_code: 'kr' },
};
const HOUSE = {
  osm_type: 'way', osm_id: 459933823, lat: '39.4912345', lon: '-117.0712345', name: '', category: 'place', type: 'house', addresstype: 'place',
  display_name: '123, Main Street, Austin, Lander County, Nevada, 89310, United States',
  address: { house_number: '123', road: 'Main Street', village: 'Austin', state: 'Nevada', country: 'United States', country_code: 'us' },
};
const STUDIO = {
  osm_type: 'node', osm_id: 2934584413, lat: '51.5320123', lon: '-0.1779456', name: 'Abbey Road Studios', category: 'amenity', type: 'studio', addresstype: 'amenity',
  display_name: 'Abbey Road Studios, 3, Abbey Road, St John\'s Wood, London, Greater London, England, NW8 9AY, United Kingdom',
  address: { amenity: 'Abbey Road Studios', house_number: '3', road: 'Abbey Road', city: 'London', state: 'England', country: 'United Kingdom', country_code: 'gb' },
};
const HOUSE_BUILDING = {
  osm_type: 'way', osm_id: 77, lat: '36.1', lon: '-86.7', name: '', category: 'building', type: 'residential', addresstype: 'building',
  display_name: 'Elm Street, Nashville, Tennessee, United States',
  address: { road: 'Elm Street', city: 'Nashville', state: 'Tennessee', country: 'United States', country_code: 'us' },
};
const TENNESSEE = {
  osm_type: 'relation', osm_id: 161838, lat: '35.7730076', lon: '-86.2820081', name: 'Tennessee', addresstype: 'state',
  display_name: 'Tennessee, United States', address: { state: 'Tennessee', country: 'United States', country_code: 'us' },
};

function createMockReqRes(query: Record<string, string | undefined>, headers: Record<string, string> = {}, method = 'GET') {
  const req = { method, query, body: undefined, headers } as never;
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    end: vi.fn().mockReturnThis(),
    setHeader: vi.fn().mockReturnThis(),
  };
  return { req, res };
}

async function ask(query: Record<string, string | undefined>, headers: Record<string, string> = {}) {
  const { req, res } = createMockReqRes(query, { 'x-forwarded-for': '203.0.113.9', ...headers });
  await handler(req, res as never);
  return { status: res.status.mock.calls.at(-1)?.[0], body: res.json.mock.calls.at(-1)?.[0], res };
}

const answer = (data: unknown, status = 200) => new Response(typeof data === 'string' ? data : JSON.stringify(data), { status });

describe('toPlaceMatch', () => {
  it('maps a place, with the country apart', () => {
    expect(toPlaceMatch(ESSEX)).toEqual({
      label: 'Essex, England', countryName: 'United Kingdom', name: 'Essex',
      geo: 'geo:51.7704679,0.4646698', osm: 'R62162', country: 'GB',
    });
    expect(toPlaceMatch(TENNESSEE)).toMatchObject({ label: 'Tennessee', countryName: 'United States', osm: 'R161838', country: 'US' });
  });

  it('writes a zip code as its town, with no OSM ID and a rounded point', () => {
    expect(toPlaceMatch(ZIP_NASHVILLE)).toEqual({
      label: '37203, Nashville, Davidson County, Middle Tennessee, Tennessee', countryName: 'United States',
      name: 'Nashville, Tennessee', geo: 'geo:36.16,-86.79', country: 'US', postcode: true,
    });
    expect(toPlaceMatch(ZIP_UKRAINE)?.name).toBe('Lokhvytsia, Poltava Oblast');
    expect(toPlaceMatch(ZIP_SEOUL)?.name).toBe('Seoul');
  });

  it('writes a named building exactly, with no town choice', () => {
    expect(toPlaceMatch(STUDIO)).toEqual({
      label: 'Abbey Road Studios, 3, Abbey Road, St John\'s Wood, London, Greater London, England, NW8 9AY', countryName: 'United Kingdom',
      name: 'Abbey Road Studios', geo: 'geo:51.5320123,-0.1779456', osm: 'N2934584413', country: 'GB',
    });
  });

  it('gives a bare address its exact point and its town', () => {
    expect(toPlaceMatch(HOUSE)).toEqual({
      label: '123, Main Street, Austin, Lander County, Nevada, 89310', countryName: 'United States',
      name: '123 Main Street', geo: 'geo:39.4912345,-117.0712345', osm: 'W459933823', country: 'US',
      town: { name: 'Austin, Nevada', geo: 'geo:39.5,-117.1' },
    });
    // A home building with no name and no house number is bare too.
    expect(toPlaceMatch(HOUSE_BUILDING)?.town).toEqual({ name: 'Nashville, Tennessee', geo: 'geo:36.1,-86.7' });
    // The town-only point is 1 decimal (about 11 km), never the house's 2-decimal cell.
    expect(toPlaceMatch({ ...HOUSE, lat: '52.123456', lon: '-1.987654' })?.town?.geo).toBe('geo:52.1,-2');
    // A street, when the typed text starts with a house number: OSM had no such number.
    const STREET = { osm_type: 'way', osm_id: 55, lat: '36.15', lon: '-86.78', name: 'Elm Street', category: 'highway', type: 'residential', addresstype: 'road',
      display_name: 'Elm Street, Nashville, Tennessee, United States', address: { road: 'Elm Street', city: 'Nashville', state: 'Tennessee', country: 'United States', country_code: 'us' } };
    expect(toPlaceMatch(STREET, '12 Elm Street, Nashville')?.town?.name).toBe('Nashville, Tennessee');
    expect(toPlaceMatch({ ...STREET, name: 'Route 66' }, 'Route 66')?.town).toBeUndefined();
    // A town is not.
    expect(toPlaceMatch(TENNESSEE)?.town).toBeUndefined();
    expect(toPlaceMatch({ ...ESSEX, lat: 'x' })).toBeNull();
  });

  it('keeps each match once, at most six', () => {
    const many = [HOUSE, ESSEX, ESSEX, ZIP_NASHVILLE, ZIP_UKRAINE, ZIP_SEOUL, TENNESSEE, { ...TENNESSEE, osm_id: 1 }, 'junk', null];
    const matches = toPlaceMatches(many);
    expect(matches).toHaveLength(6);
    expect(matches[0].osm).toBe('W459933823');
    expect(toPlaceMatches({ error: 'x' })).toEqual([]);
  });

  it('puts US matches first for a zip code typed alone, and keeps the others', () => {
    const answer = [ZIP_SEOUL, ZIP_UKRAINE, ZIP_NASHVILLE];
    expect(toPlaceMatches(answer, '37203').map(m => m.country)).toEqual(['US', 'KR', 'UA']);
    expect(toPlaceMatches(answer, ' 37203-1234 ').map(m => m.country)).toEqual(['US', 'KR', 'UA']);
    // Not a zip code alone: Nominatim's order stays.
    expect(toPlaceMatches(answer, 'Seoul 01002').map(m => m.country)).toEqual(['KR', 'UA', 'US']);
  });

  it('builds the upstream URL and reads the language', () => {
    const url = new URL(placeSearchUrl(DEFAULT_PLACE_SEARCH_URL, 'Essex, UK', 'en-gb'));
    expect(url.origin + url.pathname).toBe('https://nominatim.openstreetmap.org/search');
    expect(Object.fromEntries(url.searchParams)).toEqual({ q: 'Essex, UK', format: 'jsonv2', addressdetails: '1', limit: '10', 'accept-language': 'en-gb' });
    expect(placeSearchLanguage('de')).toBe('de');
    expect(placeSearchLanguage('en; drop')).toBe('en');
    expect(placeSearchLanguage(undefined)).toBe('en');
  });
});

describe('/api/place-search', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    __resetPlaceSearchForTests();
    __resetRateLimiterForTests();
    delete process.env.PLACE_SEARCH_URL;
  });
  afterEach(() => vi.useRealTimers());

  it('asks Nominatim once with MSP\'s User-Agent and nothing of the caller', async () => {
    mockFetch.mockImplementation(async () => answer([ESSEX, HOUSE]));
    const { status, body, res } = await ask({ q: '  Essex,   UK ', lang: 'en' }, { cookie: 'secret=1', 'user-agent': 'Browser/1' });
    expect(status).toBe(200);
    expect(body.matches).toHaveLength(2);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(new URL(url).searchParams.get('q')).toBe('Essex, UK');
    expect(init.headers).toEqual({ Accept: 'application/json', 'User-Agent': USER_AGENT });
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, max-age=3600');
  });

  it('answers a repeat from its cache, whatever the case and spacing', async () => {
    mockFetch.mockImplementation(async () => answer([ZIP_NASHVILLE, ZIP_UKRAINE]));
    await ask({ q: '37203' });
    const again = await ask({ q: ' 37203 ' });
    expect(again.status).toBe(200);
    expect(again.body.matches.map((m: { name: string }) => m.name)).toEqual(['Nashville, Tennessee', 'Lokhvytsia, Poltava Oblast']);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('searches an address, and refuses only an empty or too long text', async () => {
    mockFetch.mockImplementation(async () => answer([HOUSE]));
    const { status, body } = await ask({ q: '123 Main St, Austin' });
    expect(status).toBe(200);
    expect(body.matches[0].town.name).toBe('Austin, Nevada');
    expect((await ask({ q: '' })).status).toBe(400);
    expect((await ask({ q: 'x'.repeat(101) })).status).toBe(400);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('does not cache an answer that is not a list', async () => {
    mockFetch.mockImplementation(async () => answer({ error: 'busy' }));
    expect((await ask({ q: 'Essex' })).status).toBe(502);
    mockFetch.mockImplementation(async () => answer([ESSEX]));
    const again = await ask({ q: 'Essex' });
    expect(again.status).toBe(200);
    expect(again.body.matches).toHaveLength(1);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('spaces its calls to Nominatim at least a second apart', async () => {
    vi.useFakeTimers();
    const times: number[] = [];
    mockFetch.mockImplementation(async () => { times.push(Date.now()); return answer([ESSEX]); });
    const first = ask({ q: 'Essex' });
    const second = ask({ q: 'Tennessee' });
    await vi.advanceTimersByTimeAsync(1500);
    await Promise.all([first, second]);
    expect(times).toHaveLength(2);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(1100);
  });

  it('turns a press away rather than queue it for long', async () => {
    vi.useFakeTimers();
    mockFetch.mockImplementation(async () => answer([ESSEX]));
    const pending = ['a1', 'b1', 'c1', 'd1', 'e1'].map(q => ask({ q: q.replace(/\d/, '') + 'x' }));
    const sixth = await ask({ q: 'sixth' });
    expect(sixth.status).toBe(503);
    await vi.advanceTimersByTimeAsync(10_000);
    await Promise.all(pending);
  });

  it('limits one caller', async () => {
    mockFetch.mockImplementation(async () => answer([]));
    vi.useFakeTimers();
    let last = 0;
    for (let i = 0; i < 31; i++) {
      const pending = ask({ q: `place ${'x'.repeat(i + 1)}` });
      await vi.advanceTimersByTimeAsync(1200);
      last = (await pending).status;
    }
    expect(last).toBe(429);
  });

  it('reports a failed search without its details', async () => {
    mockFetch.mockImplementation(async () => answer('blocked', 403));
    expect((await ask({ q: 'Essex' })).status).toBe(502);
    mockFetch.mockRejectedValue(new Error('timeout'));
    expect((await ask({ q: 'Tennessee' })).status).toBe(502);
  });

  it('refuses an answer too large to be Nominatim\'s', async () => {
    mockFetch.mockImplementation(async () => answer('[' + '{},'.repeat(100_000) + '{}]'));
    expect((await ask({ q: 'Essex' })).status).toBe(502);
  });

  it('switches the service with PLACE_SEARCH_URL', async () => {
    process.env.PLACE_SEARCH_URL = 'https://geo.example/search';
    mockFetch.mockImplementation(async () => answer([ESSEX]));
    await ask({ q: 'Essex' });
    expect(String(mockFetch.mock.calls[0][0]).startsWith('https://geo.example/search?')).toBe(true);
  });

  it('allows only GET', async () => {
    const { req, res } = createMockReqRes({ q: 'Essex' }, {}, 'POST');
    await handler(req, res as never);
    expect(res.status).toHaveBeenCalledWith(405);
  });
});
