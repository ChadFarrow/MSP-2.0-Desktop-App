import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  applyPlace,
  locationList,
  locationProblems,
  mapLink,
  placeQueryProblem,
  searchPlaces,
  withText,
  MAX_LOCATION_TEXT,
  type PlaceMatch,
} from './location';
import { placeQueryProblem as serverPlaceQueryProblem } from '../../api/_utils/placeSearch';
import { migrateStoredLocations, parseRssFeed, parsePublisherRssFeed } from './xmlParser';
import { regenerateAlbumGuids } from './regenerateGuids';
import { generateRssFeed, generatePublisherRssFeed } from './xmlGenerator';
import { getShouldFixIssues } from './feedChecks';
import { createEmptyAlbum, createEmptyPublisherFeed } from '../types/feed';

const feedXml = (channelExtra: string, itemExtra = '') => `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:podcast="https://podcastindex.org/namespace/1.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" version="2.0">
  <channel>
    <title>Test Feed</title>
    <itunes:author>Test Artist</itunes:author>
    <description>A test feed</description>
    <language>en</language>
    <podcast:medium>music</podcast:medium>
    ${channelExtra}
    <item>
      <title>Track 1</title>
      <guid isPermaLink="false">track-guid-1</guid>
      <enclosure url="https://example.com/1.mp3" length="1234567" type="audio/mpeg"/>
      <itunes:duration>03:45</itunes:duration>
      ${itemExtra}
    </item>
  </channel>
</rss>`;

const CREATOR = '<podcast:location rel="creator" geo="geo:30.2711286,-97.7436995" osm="R113314" country="US">Austin</podcast:location>';
const SUBJECT = '<podcast:location rel="subject" geo="geo:-27.8611449,153.3162701" osm="R16317988" country="AU">Dreamworld</podcast:location>';

const locationTags = (xml: string) => xml.match(/<podcast:location[^>]*>[^<]*<\/podcast:location>/g) ?? [];

describe('podcast:location import', () => {
  it('reads every channel location with its attributes', () => {
    const album = parseRssFeed(feedXml(CREATOR + SUBJECT));
    expect(album.locations).toEqual([
      { text: 'Austin', rel: 'creator', geo: 'geo:30.2711286,-97.7436995', osm: 'R113314', country: 'US' },
      { text: 'Dreamworld', rel: 'subject', geo: 'geo:-27.8611449,153.3162701', osm: 'R16317988', country: 'AU' },
    ]);
    // Modelled, so not also in the passthrough (it would be written twice).
    expect(album.unknownChannelElements?.['podcast:location']).toBeUndefined();
  });

  it('keeps a text-only location without inventing attributes', () => {
    const album = parseRssFeed(feedXml('<podcast:location>Hogwarts</podcast:location>'));
    expect(album.locations).toEqual([{ text: 'Hogwarts' }]);
  });

  it('gives a feed without the tag an empty list', () => {
    expect(parseRssFeed(feedXml('')).locations).toEqual([]);
  });

  it('reads publisher feed locations', () => {
    const publisher = parsePublisherRssFeed(feedXml(CREATOR).replace('<podcast:medium>music', '<podcast:medium>publisher'));
    expect(publisher.locations).toEqual([
      { text: 'Austin', rel: 'creator', geo: 'geo:30.2711286,-97.7436995', osm: 'R113314', country: 'US' },
    ]);
    expect(publisher.unknownChannelElements?.['podcast:location']).toBeUndefined();
  });
});

describe('podcast:location round trip', () => {
  it('writes channel locations once each, in order', () => {
    const xml = generateRssFeed(parseRssFeed(feedXml(CREATOR + SUBJECT)));
    expect(locationTags(xml)).toEqual([CREATOR, SUBJECT]);
  });

  it('keeps item-level locations through the passthrough', () => {
    const item = '<podcast:location rel="subject" country="GB">Marlow</podcast:location>';
    const xml = generateRssFeed(parseRssFeed(feedXml(CREATOR, item)));
    const tags = locationTags(xml);
    expect(tags).toHaveLength(2);
    expect(tags[0]).toBe(CREATOR);
    expect(xml).toContain('>Marlow</podcast:location>');
  });

  it('is stable on a second save', () => {
    const first = generateRssFeed(parseRssFeed(feedXml(CREATOR + SUBJECT)));
    expect(generateRssFeed(parseRssFeed(first))).toBe(first);
  });

  it('writes publisher feed locations', () => {
    const publisher = { ...createEmptyPublisherFeed(), title: 'P', locations: [{ text: 'Austin', rel: 'creator', country: 'US' }] };
    expect(locationTags(generatePublisherRssFeed(publisher))).toEqual([
      '<podcast:location rel="creator" country="US">Austin</podcast:location>',
    ]);
  });

  it('leaves out a location without a place name, and escapes the rest', () => {
    const album = {
      ...createEmptyAlbum(),
      locations: [
        { text: '   ', rel: 'creator', geo: 'geo:1,2' },
        { text: 'Tom & Jerry\'s <Place>', rel: 'subject', geo: ' geo:1,2 ', osm: '' },
      ],
    };
    expect(locationTags(generateRssFeed(album))).toEqual([
      '<podcast:location rel="subject" geo="geo:1,2">Tom &amp; Jerry&apos;s &lt;Place&gt;</podcast:location>',
    ]);
  });

  it('survives a damaged draft', () => {
    const album = { ...createEmptyAlbum(), locations: 'nope' as unknown as [] };
    expect(() => generateRssFeed(album)).not.toThrow();
    expect(locationList([null, 3, [], { text: 'Ok' }, { text: 5 }])).toEqual([{ text: 'Ok' }]);
  });
});

describe('locationProblems', () => {
  it('accepts the spec examples', () => {
    expect(locationProblems({ text: 'Austin', rel: 'creator', geo: 'geo:30.2711286,-97.7436995', osm: 'R113314', country: 'US' })).toEqual([]);
    expect(locationProblems({ text: 'Gitmo Nation', geo: 'geo:39.7837304,-100.445882;u=3900000', osm: 'R148838', country: 'US' })).toEqual([]);
    expect(locationProblems({ text: 'Paris', osm: 'R7444#188' })).toEqual([]);
    expect(locationProblems({ text: 'Hogwarts', rel: 'subject' })).toEqual([]);
  });

  it('reports a blank name and nothing else', () => {
    const problems = locationProblems({ text: ' ', geo: 'bad' });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/no place name/);
  });

  it('reports bad attributes and a long name', () => {
    const problems = locationProblems({ text: 'x'.repeat(MAX_LOCATION_TEXT + 1), geo: '30.1,97.2', osm: '113314', country: 'usa' });
    expect(problems).toHaveLength(4);
  });

  it('shows in the Feed check for albums and publishers', () => {
    const album = { ...createEmptyAlbum(), locations: [{ text: 'Austin', country: 'Texas' }] };
    const albumIssues = getShouldFixIssues({ feedType: 'album', album, publisherFeed: null })
      .filter(issue => issue.code === 'location-invalid');
    expect(albumIssues).toHaveLength(1);
    expect(albumIssues[0].message).toMatch(/^Location "Austin": The country "Texas"/);
    expect(albumIssues[0].area).toBe('feed');

    const publisherFeed = { ...createEmptyPublisherFeed(), locations: [{ text: '' }] };
    const publisherIssues = getShouldFixIssues({ feedType: 'publisher', album: createEmptyAlbum(), publisherFeed })
      .filter(issue => issue.code === 'location-invalid');
    expect(publisherIssues).toHaveLength(1);
  });
});

describe('place search (client)', () => {
  afterEach(() => vi.unstubAllGlobals());

  const essex: PlaceMatch = { label: 'Essex, England', countryName: 'United Kingdom', name: 'Essex', geo: 'geo:51.7704679,0.4646698', osm: 'R62162', country: 'GB' };
  const zip: PlaceMatch = { label: '37203, Nashville, Davidson County, Middle Tennessee, Tennessee', countryName: 'United States', name: 'Nashville, Tennessee', geo: 'geo:36.15,-86.79', country: 'US', postcode: true };

  it('asks MSP\'s own server, never OpenStreetMap directly', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ matches: [essex] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await searchPlaces('  Essex,   UK ', 'en-gb')).toEqual([essex]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = String((fetchMock.mock.calls[0] as unknown[])[0]);
    expect(url.startsWith('/api/place-search?')).toBe(true);
    const params = new URL(url, 'https://x').searchParams;
    expect(params.get('q')).toBe('Essex, UK');
    expect(params.get('lang')).toBe('en-gb');
  });

  it('shows the server\'s message on a refusal', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Too many searches.' }), { status: 429 })));
    await expect(searchPlaces('Essex', 'en')).rejects.toThrow('Too many searches.');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    await expect(searchPlaces('Essex', 'en')).rejects.toThrow(/Couldn't reach/);
  });

  it('keeps the typed name, but a zip code gives way to its town', () => {
    expect(applyPlace({ text: 'Essex, UK', rel: 'creator' }, essex)).toEqual({
      rel: 'creator', text: 'Essex, UK', geo: 'geo:51.7704679,0.4646698', osm: 'R62162', country: 'GB',
    });
    expect(applyPlace({ text: '37203', rel: 'creator' }, zip)).toEqual({
      rel: 'creator', text: 'Nashville, Tennessee', geo: 'geo:36.15,-86.79', country: 'US',
    });
  });

  it('writes only the town of a bare address when asked', () => {
    const house: PlaceMatch = {
      label: '123, Main Street, Austin, Lander County, Nevada, 89310', countryName: 'United States', name: '123 Main Street',
      geo: 'geo:39.4912345,-117.0712345', osm: 'W459933823', country: 'US', town: { name: 'Austin, Nevada', geo: 'geo:39.5,-117.1' },
    };
    const typed = { text: '123 Main St, Austin', rel: 'creator' };
    expect(applyPlace(typed, house, true)).toEqual({ rel: 'creator', text: 'Austin, Nevada', geo: 'geo:39.5,-117.1', country: 'US' });
    expect(applyPlace(typed, house)).toEqual({ rel: 'creator', text: '123 Main St, Austin', geo: 'geo:39.4912345,-117.0712345', osm: 'W459933823', country: 'US' });
    // townOnly without a town writes the place as usual.
    expect(applyPlace(typed, essex, true).osm).toBe('R62162');
  });

  it('replaces every map detail of an earlier pick', () => {
    const before = { text: 'Essex', rel: 'creator', geo: 'geo:1,2', osm: 'R1', country: 'GB' };
    expect(applyPlace(before, zip)).not.toHaveProperty('osm');
  });

  it('drops the map details when the name changes', () => {
    const picked = { text: 'Essex, UK', rel: 'creator', geo: 'geo:51.77,0.46', osm: 'R62162', country: 'GB' };
    expect(withText(picked, 'Essex, UKx', 'creator')).toEqual({ text: 'Essex, UKx', rel: 'creator' });
    // An imported tag with no rel stays a subject (the spec default).
    expect(withText({ text: 'Hogwarts' }, 'Hogwarts!', 'subject')).toEqual({ text: 'Hogwarts!' });
    expect(withText(undefined, 'D', 'creator')).toEqual({ text: 'D', rel: 'creator' });
  });

  it('links to the place, else to its point', () => {
    expect(mapLink({ text: 'Essex', osm: 'R62162' })).toBe('https://www.openstreetmap.org/relation/62162');
    expect(mapLink({ text: 'Nashville', geo: 'geo:36.15,-86.79' })).toBe('https://www.openstreetmap.org/?mlat=36.15&mlon=-86.79#map=11/36.15/-86.79');
    expect(mapLink({ text: 'Nowhere' })).toBeNull();
  });

  it('allows addresses, and refuses only an empty or too long text, as the server does', () => {
    const cases: [string, boolean][] = [
      ['Essex, UK', true], ['37203', true], ['90210, USA', true], ['01-002', true], ['Nashville, TN', true],
      ['Tennessee', true], ['Franklin, Tennessee', true], ['Graceland', true], ['Route 66', true],
      ['10 Downing Street, London', true], ['123 Main St, Austin', true], ['SW1A 2AA', true],
      ['', false], [' x ', false], ['x'.repeat(101), false],
    ];
    for (const [query, ok] of cases) {
      expect(placeQueryProblem(query) === null, query).toBe(ok);
      expect(serverPlaceQueryProblem(query), query).toBe(placeQueryProblem(query));
    }
  });
});

describe('places in old drafts and templates', () => {
  it('moves an old draft\'s passthrough tags into the field, so a new one is not written twice', () => {
    // What a draft saved before this change holds: the tag in the passthrough.
    const old = { ...parseRssFeed(feedXml(CREATOR)), locations: undefined } as ReturnType<typeof parseRssFeed>;
    old.unknownChannelElements = { 'podcast:location': { '#text': 'Austin', '@_rel': 'creator', '@_osm': 'R113314' }, 'podcast:foo': 'bar' };
    const migrated = migrateStoredLocations(old);
    expect(migrated.locations).toEqual([{ text: 'Austin', rel: 'creator', osm: 'R113314' }]);
    expect(migrated.unknownChannelElements).toEqual({ 'podcast:foo': 'bar' });
    expect(migrateStoredLocations(migrated)).toBe(migrated);
    expect(locationTags(generateRssFeed(migrated))).toEqual(['<podcast:location rel="creator" osm="R113314">Austin</podcast:location>']);
  });

  it('gives a template copy no place of the source artist', () => {
    const item = '<podcast:location rel="subject" country="GB">Marlow</podcast:location>';
    const copy = regenerateAlbumGuids(parseRssFeed(feedXml(CREATOR, item)));
    expect(copy.locations).toEqual([]);
    expect(locationTags(generateRssFeed(copy))).toEqual([]);
  });
});
