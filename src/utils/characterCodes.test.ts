/**
 * Character codes in a feed: &#39; or &#x2019; in place of the character itself.
 * WordPress writes them in text and in addresses. What a person reads in the
 * editor must be what an app shows, and a save must not change it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parsePublisherRssFeed, parseRssFeed } from './xmlParser';
import { generatePublisherRssFeed, generateRssFeed } from './xmlGenerator';
import { generateTestAlbum } from './testData';
import { createEmptyPublisherFeed, createEmptyRemoteItem } from '../types/feed';

// An apostrophe, accents, an emoji, a plain &, and codes that a person shows on purpose.
const TEXT = `It's “café” 🎵 AT&T, write &#39; or &amp; or <b>`;
const URL_TEXT = `https://example.com/Dave's Not Here/é.mp3?a=1&b=2`;

/** The same feed, with each such character written as a code. */
const withCodes = (xml: string): string => xml
  .replace(/&amp;/g, '&#38;')
  .replace(/&apos;/g, '&#39;')
  .replace(/&quot;/g, '&#x22;')
  .replace(/&lt;/g, '&#60;')
  .replace(/&gt;/g, '&#X3E;')
  .replace(/\P{ASCII}/gu, char => `&#${char.codePointAt(0)};`);

const saveAlbum = (xml: string) => generateRssFeed(parseRssFeed(xml));
const savePublisher = (xml: string) => generatePublisherRssFeed(parsePublisherRssFeed(xml));
const feed = (channel: string, item = '') =>
  `<rss xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel><title>T</title><podcast:guid>g</podcast:guid>${channel}<item><title>One</title><guid>1</guid>${item}<enclosure url="https://example.com/1.mp3" length="1" type="audio/mpeg"/></item></channel></rss>`;

function albumXml(): string {
  const album = generateTestAlbum();
  const person = { name: TEXT, href: URL_TEXT, img: URL_TEXT, roles: [{ group: 'music' as const, role: 'vocalist' }] };
  Object.assign(album, {
    title: TEXT, author: TEXT, description: TEXT, link: URL_TEXT, keywords: TEXT, ownerName: TEXT,
    imageUrl: URL_TEXT, imageTitle: TEXT, imageLink: URL_TEXT, imageDescription: TEXT,
    managingEditor: TEXT, webMaster: TEXT, persons: [person], funding: [{ url: URL_TEXT, text: TEXT }],
  });
  album.value.recipients[0].name = TEXT;
  Object.assign(album.tracks[0], {
    title: TEXT, description: TEXT, guid: TEXT, enclosureUrl: URL_TEXT, trackArtUrl: URL_TEXT, transcriptUrl: URL_TEXT,
    overridePersons: true, persons: [{ ...person, name: `${TEXT} 2` }],
  });
  return generateRssFeed(album);
}

function publisherXml(): string {
  return generatePublisherRssFeed({
    ...createEmptyPublisherFeed(), title: TEXT, author: TEXT, description: TEXT, link: URL_TEXT, ownerName: TEXT,
    podcastGuid: 'g', imageUrl: URL_TEXT, value: generateTestAlbum().value,
    remoteItems: [{ ...createEmptyRemoteItem(), feedGuid: 'a', feedUrl: URL_TEXT, title: TEXT, image: URL_TEXT }],
  });
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00Z')); });
afterEach(() => { vi.useRealTimers(); });

describe('character codes', () => {
  it('reads each text and address of an album as its characters', () => {
    const album = parseRssFeed(withCodes(albumXml()));
    expect(album).toMatchObject({
      title: TEXT, author: TEXT, description: TEXT, link: URL_TEXT, keywords: TEXT, ownerName: TEXT, imageUrl: URL_TEXT,
      persons: [{ name: TEXT, href: URL_TEXT }], funding: [{ url: URL_TEXT, text: TEXT }],
    });
    expect(album.value.recipients[0].name).toBe(TEXT);
    expect(album.tracks[0]).toMatchObject({ title: TEXT, description: TEXT, enclosureUrl: URL_TEXT, trackArtUrl: URL_TEXT });
  });

  it.each([
    ['album', albumXml, saveAlbum],
    ['publisher feed', publisherXml, savePublisher],
  ])('saves a whole %s with codes as the same feed without them, twice in a row', (_, make, save) => {
    const plain = make();
    const coded = withCodes(plain);
    expect(coded).toContain('&#39;');
    expect(save(plain)).toBe(plain);
    expect(save(coded)).toBe(plain);
    expect(save(save(coded))).toBe(plain);
  });

  it('keeps a code that is shown on purpose', () => {
    const xml = feed('<description>Write &amp;#39; and &amp;amp; in XML</description>');
    expect(parseRssFeed(xml).description).toBe('Write &#39; and &amp; in XML');
    expect(saveAlbum(xml)).toContain('Write &amp;#39; and &amp;amp; in XML\n');
  });

  it('leaves the codes of HTML in a CDATA part to the app that shows the HTML', () => {
    const xml = feed('<description><![CDATA[<p>It&#8217;s &rsquo;here&rsquo;</p>]]></description>');
    expect(parseRssFeed(xml).description).toBe('<p>It&#8217;s &rsquo;here&rsquo;</p>');
  });

  it('keeps an element that MSP does not know, with its characters', () => {
    const saved = saveAlbum(feed('<podcast:txt purpose="it&#39;s">D&#39;A</podcast:txt>', '<x:note xmlns:x="urn:x" by="D&#39;A">caf&#233;</x:note>'));
    expect(saved).toContain('it&apos;s');
    expect(saved).toContain('D&apos;A');
    expect(saved).toContain('café');
    expect(saved).not.toContain('&amp;');
  });

  it('gives the same text on the second load when a code stands for a space or a line end', () => {
    const xml = feed('<description>&#32;One&#13;&#10;Two&#xD;Three&#13;</description><copyright>x&#13;&#10;y</copyright><podcast:location geo="geo:1,2">&#13;A&#13;&#10;B&#32;</podcast:location>');
    expect(parseRssFeed(xml).description).toBe('One\nTwo\nThree');
    expect(saveAlbum(saveAlbum(xml))).toBe(saveAlbum(xml));
  });

  it('drops a code for a character that XML forbids, and leaves an impossible one', () => {
    expect(parseRssFeed(feed('<description>a&#0;b&#1;c&#xD800;d&#1114112;e</description>')).description).toBe('abcd&#1114112;e');
  });

  it('reads a long feed with many codes', () => {
    const text = '&#8217;x'.repeat(200_000);
    expect(parseRssFeed(feed(`<description>${text}</description>`)).description).toHaveLength(400_000);
  });
});
