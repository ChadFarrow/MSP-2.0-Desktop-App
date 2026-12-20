import { describe, it, expect } from 'vitest';
import { feedFileName, toFileNamePart } from './downloadName';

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
