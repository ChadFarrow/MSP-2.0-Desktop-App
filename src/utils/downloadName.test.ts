import { describe, it, expect } from 'vitest';
import { catalogFiles, feedFileName, fileNameOfFile, fileNameOfUrl, safeFileName, toFileNamePart } from './downloadName';
import { createEmptyAlbum, createEmptyPublisherFeed } from '../types/feed';
import { generatePublisherRssFeed, generateRssFeed } from './xmlGenerator';

describe('feedFileName', () => {
  it.each([
    ['capitals and spaces', 'My Album', 'my_album.xml'],
    ['a name that is fine already', 'my_album', 'my_album.xml'],
    ['dots and hyphens stay', 'Vol. 2 Re-Issue', 'vol._2_re-issue.xml'],
    ['accents', 'Café Señorita Über', 'cafe_senorita_uber.xml'],
    ['an accent typed as its own character', 'Cafe\u0301', 'cafe.xml'],
    ['Latin letters with no accent to strip', 'Rødgrød Straße Æon Łódź', 'rodgrod_strasse_aeon_lodz.xml'],
    ['the Turkish capital I', 'İstanbul', 'istanbul.xml'],
    ['double and end underscores', '__My  (Live)__Album!!', 'my_live_album.xml'],
    ['a dot at each end', '...Hidden...', 'hidden.xml'],
    ['some letters that are not Latin', '東京 Nights', 'nights.xml'],
    ['only letters that are not Latin', '東京の夜', 'feed.xml'],
    ['only Cyrillic letters', 'Мой Альбом', 'feed.xml'],
    ['only symbols', '!!! ???', 'feed.xml'],
    ['only dots and hyphens', '.-.', 'feed.xml'],
    ['a path', '../../Etc/Passwd', 'etc_passwd.xml'],
    ['an empty title', '', 'feed.xml'],
    ['no title', undefined, 'feed.xml'],
  ])('%s', (_case, title, expected) => {
    expect(feedFileName(title)).toBe(expected);
  });

  it('puts the publisher first', () => {
    expect(feedFileName('My Catalog', 'James Goulding')).toBe('james_goulding_my_catalog.xml');
    expect(feedFileName('', 'James Goulding')).toBe('james_goulding_feed.xml');
  });

  it('leaves out a publisher with no usable letter', () => {
    expect(feedFileName('My Catalog', '')).toBe('my_catalog.xml');
    expect(feedFileName('My Catalog', '東京')).toBe('my_catalog.xml');
    expect(feedFileName('夜', '東京')).toBe('feed.xml');
  });

  it('cuts a very long title and publisher, with no separator at the cut', () => {
    expect(feedFileName('A'.repeat(500))).toBe(`${'a'.repeat(100)}.xml`);
    expect(feedFileName(`${'A'.repeat(99)} ${'B'.repeat(99)}`)).toBe(`${'a'.repeat(99)}.xml`);
    // 255 is the limit of one file name on the common file systems.
    expect(feedFileName('A'.repeat(500), 'B'.repeat(500)).length).toBeLessThan(255);
  });
});

describe('toFileNamePart', () => {
  it('joins words with one hyphen by default', () => {
    expect(toFileNamePart('  My Café -- Vol. 2  ')).toBe('my-cafe-vol-2');
  });

  it('cuts at 50 characters, or at maxLength, with no hyphen at the cut', () => {
    expect(toFileNamePart('A'.repeat(200))).toBe('a'.repeat(50));
    expect(toFileNamePart('Abcd Efgh', { maxLength: 5 })).toBe('abcd');
  });

  it('uses the fallback for a text with no usable letter', () => {
    expect(toFileNamePart('東京')).toBe('feed');
    expect(toFileNamePart(undefined)).toBe('feed');
    expect(toFileNamePart('東京', { fallback: 'untitled' })).toBe('untitled');
  });
});

describe('the name of an imported feed', () => {
  it('wins over the title, exactly as it was', () => {
    expect(feedFileName('My Album', undefined, 'Feed.XML')).toBe('Feed.XML');
    expect(feedFileName('My Catalog', 'James Goulding', 'publisher.rss')).toBe('publisher.rss');
  });

  it('gives way to the title when the stored name is not usable', () => {
    expect(feedFileName('My Album', undefined, '')).toBe('my_album.xml');
    // A stored draft can hold anything: a hand edit, or another script on the origin.
    expect(feedFileName('My Album', undefined, 42 as unknown as string)).toBe('my_album.xml');
  });

  it('never reaches the XML', () => {
    const album = { ...createEmptyAlbum(), title: 'A' };
    expect(generateRssFeed({ ...album, sourceFileName: 'Secret Name.xml' })).toBe(generateRssFeed(album));
    const publisher = { ...createEmptyPublisherFeed(), title: 'P' };
    expect(generatePublisherRssFeed({ ...publisher, sourceFileName: 'Secret Name.xml' })).toBe(generatePublisherRssFeed(publisher));
  });
});

describe('safeFileName', () => {
  it.each([
    ['a plain name', 'My Album (Live).xml', 'My Album (Live).xml'],
    ['letters that are not Latin', '東京の夜.xml', '東京の夜.xml'],
    ['a path', '../../etc/Feed.xml', 'Feed.xml'],
    ['a Windows path', 'C:\\feeds\\Feed.xml', 'Feed.xml'],
    ['control characters', 'fe\u0000ed\n.xml\u007f', 'feed.xml'],
    ['a direction mark that disguises the extension', 'feed\u202elmx.exe', 'feedlmx.exe'],
    ['spaces at the ends', '  feed.xml ', 'feed.xml'],
    ['the longest name a file system takes', `${'a'.repeat(251)}.xml`, `${'a'.repeat(251)}.xml`],
    ['a longer one', `${'a'.repeat(252)}.xml`, undefined],
    ['a folder only', 'feeds/', undefined],
    ['dots only', '..', undefined],
    ['nothing', '', undefined],
    ['not a string', null, undefined],
  ])('%s', (_case, name, expected) => {
    expect(safeFileName(name)).toBe(expected);
  });
});

describe('fileNameOfFile', () => {
  it.each([
    ['feed.xml', 'feed.xml'],
    ['My_Album.XML', 'My_Album.XML'],
    ['feed', 'feed'],
    ['my_album (1).xml', 'my_album.xml'],
    ['my_album(2).xml', 'my_album.xml'],
    ['my_album (1) (1).xml', 'my_album.xml'],
    ['Live (1999).xml', 'Live (1999).xml'],
    ['Album (1) remix.xml', 'Album (1) remix.xml'],
    ['(1).xml', '(1).xml'],
  ])('%s -> %s', (name, expected) => {
    expect(fileNameOfFile(name)).toBe(expected);
  });
});

describe('fileNameOfUrl', () => {
  it.each([
    ['https://example.com/music/Feed.xml', 'Feed.xml'],
    ['https://example.com/podcast.rss?token=1#top', 'podcast.rss'],
    ['https://example.com/My%20Album.XML', 'My Album.XML'],
    // The server has this exact file, so the number stays.
    ['https://example.com/my_album%20(1).xml', 'my_album (1).xml'],
    ['https://example.com/', undefined],
    ['https://example.com/feed', undefined],
    ['https://example.com/feed.xml/', undefined],
    ['https://example.com/rss.php?file=feed.xml', undefined],
    ['https://example.com/.xml', undefined],
    ['https://example.com/%E0%A4%A.xml', undefined],
    ['not a url', undefined],
    ['https://musicsideproject.com/api/hosted/dfc51831-1d1b-4f06-80e3-2f7051dc4052.xml', undefined],
    ['https://msp.podtards.com/api/hosted/dfc51831-1d1b-4f06-80e3-2f7051dc4052.xml', undefined],
    ['https://musicsideproject.com/api/feed/npub1abc/dfc51831-1d1b-4f06-80e3-2f7051dc4052.xml', undefined],
    [`https://blossom.example/${'a1'.repeat(32)}.xml`, undefined],
  ])('%s -> %s', (url, expected) => {
    expect(fileNameOfUrl(url)).toBe(expected);
  });
});

describe('catalogFiles', () => {
  const item = (title: string, feedUrl?: string) => ({ title, feedGuid: 'GUID-1', feedUrl });

  it('names each file after the one at the address', () => {
    expect(catalogFiles([item('One', 'https://a.com/One.xml'), item('Two', 'https://a.com/my%20two.rss')]))
      .toEqual([{ fileName: 'One.xml' }, { fileName: 'my two.rss' }]);
  });

  it('keeps the title name for an MSP feed and an address with no file name', () => {
    expect(catalogFiles([
      item('My Album', 'https://musicsideproject.com/api/hosted/dfc51831-1d1b-4f06-80e3-2f7051dc4052.xml'),
      item('', 'https://a.com/feed/'),
      item('No address'),
    ])).toEqual([
      { fileName: 'my-album-with-publisher.xml' },
      { fileName: 'guid-1-with-publisher.xml' },
      { fileName: 'no-address-with-publisher.xml' },
    ]);
  });

  it('puts the title in front of a name that two albums share, also in other case', () => {
    expect(catalogFiles([
      item('One', 'https://a.com/one/feed.xml'),
      item('Two', 'https://a.com/two/Feed.xml'),
      item('Three', 'https://a.com/three.xml'),
    ])).toEqual([
      { fileName: 'one-feed.xml', uploadAs: 'feed.xml' },
      { fileName: 'two-Feed.xml', uploadAs: 'Feed.xml' },
      { fileName: 'three.xml' },
    ]);
  });

  it('gives every file its own name when the titles are the same too', () => {
    const files = catalogFiles([
      item('東京', 'https://a.com/1/feed.xml'),
      item('夜', 'https://a.com/2/feed.xml'),
      item('東京', 'https://a.com/3'),
      item('夜', 'https://a.com/4'),
      item('X', 'https://a.com/feed-feed.xml'),
    ]);
    expect(files.map(f => f.fileName)).toEqual([
      'feed-feed.xml', '2-feed-feed.xml', 'feed-with-publisher.xml', '2-feed-with-publisher.xml', '3-feed-feed.xml',
    ]);
    // The name on the server was free no more, so the row says what it is there.
    expect(files[4].uploadAs).toBe('feed-feed.xml');
  });

  it('names a very large catalog of equal names in a moment', () => {
    const items = Array.from({ length: 20000 }, () => item('A', 'https://a.com/feed.xml'));
    const start = performance.now();
    expect(new Set(catalogFiles(items).map(f => f.fileName)).size).toBe(items.length);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
