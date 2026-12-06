import { afterEach, describe, expect, it, vi } from 'vitest';
import { albumStorage, publisherStorage, STORAGE_KEYS, videoStorage } from './storage';
import { createEmptyAlbum, createEmptyPublisherFeed, createEmptyTrack } from '../types/feed';
import { generatePublisherRssFeed, generateRssFeed } from './xmlGenerator';

// Vitest runs in node, which has no usable localStorage: stub a Map-backed one.
function stubLocalStorage() {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => { data.set(k, String(v)); },
    removeItem: (k: string) => { data.delete(k); },
  });
  return data;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a stored draft that is damaged', () => {
  // No code path of MSP writes these values: the parser and the editor give
  // strings and arrays. They come from a hand edit or another script on this
  // origin, and each one stopped the app at start or made View Feed and Save throw.
  const role = { group: 'music', role: 'band' };

  it('gives a person a text name and drops a link that is not text', () => {
    const data = stubLocalStorage();
    const album = createEmptyAlbum();
    const track = createEmptyTrack(1);
    data.set(STORAGE_KEYS.ALBUM_DATA, JSON.stringify({
      ...album,
      persons: [
        { name: ['A', 'B'], href: { x: 1 }, img: 5, npub: null, roles: [role] },
        { name: 311, href: 'https://example.com/a', img: 'https://example.com/a.jpg', npub: 'npub1x', roles: [role] },
        { name: null, roles: [role] },
        { name: 42, href: 7, group: 'writing', role: 'author' }
      ],
      tracks: [{ ...track, persons: [{ name: { first: 'X' }, roles: [role] }] }]
    }));

    const loaded = albumStorage.load()!;
    expect(loaded.persons.map(p => p.name)).toEqual(['', '311', '', '42']);
    expect(loaded.persons[0]).not.toHaveProperty('href');
    expect(loaded.persons[0]).not.toHaveProperty('img');
    expect(loaded.persons[0]).not.toHaveProperty('npub');
    expect(loaded.persons[1]).toMatchObject({ href: 'https://example.com/a', img: 'https://example.com/a.jpg', npub: 'npub1x' });
    expect(loaded.persons[3]).toEqual({ name: '42', roles: [{ group: 'writing', role: 'author' }] });
    expect(loaded.persons.every(p => p.roles.length === 1)).toBe(true);
    expect(loaded.tracks[0].persons[0].name).toBe('');
    // The old load kept these values, and the generator threw on them
    // ("str.charCodeAt is not a function" in escapeXml).
    expect(() => generateRssFeed(loaded)).not.toThrow();
    expect(generateRssFeed(loaded)).toContain('>311</podcast:person>');
  });

  it('reads a person or track list that is not a list as empty, and skips an entry that is not an object', () => {
    const data = stubLocalStorage();
    const album = createEmptyAlbum();
    const track = createEmptyTrack(1);
    data.set(STORAGE_KEYS.ALBUM_DATA, JSON.stringify({
      ...album,
      persons: { name: 'Not a list' },
      tracks: [{ ...track, persons: 'not a list' }, null, ['x'], { ...track, persons: [null, 'x', ['y'], { name: 'Kept', roles: [role] }] }]
    }));
    data.set(STORAGE_KEYS.VIDEO_DATA, JSON.stringify({ ...album, persons: 7, tracks: { 0: track } }));

    const loaded = albumStorage.load()!;
    expect(loaded.persons).toEqual([]);
    expect(loaded.tracks[0].persons).toEqual([]);
    expect(loaded.tracks).toHaveLength(2);
    expect(loaded.tracks[1].persons.map(p => p.name)).toEqual(['Kept']);
    expect(loaded.title).toBe(album.title);
    expect(() => generateRssFeed(loaded)).not.toThrow();
    const video = videoStorage.load()!;
    expect(video.persons).toEqual([]);
    expect(video.tracks).toEqual([]);
    expect(() => generateRssFeed(video)).not.toThrow();
  });

  it('checks the persons of a publisher draft too', () => {
    const data = stubLocalStorage();
    const feed = createEmptyPublisherFeed();
    data.set(STORAGE_KEYS.PUBLISHER_DATA, JSON.stringify({
      ...feed,
      persons: [{ name: ['A'], href: 3, roles: [role] }, null, { name: 'Label', roles: [role] }]
    }));

    const loaded = publisherStorage.load()!;
    expect(loaded.persons.map(p => p.name)).toEqual(['', 'Label']);
    expect(loaded.persons[0]).not.toHaveProperty('href');
    expect(() => generatePublisherRssFeed(loaded)).not.toThrow();

    data.set(STORAGE_KEYS.PUBLISHER_DATA, JSON.stringify({ ...feed, persons: 'x' }));
    expect(publisherStorage.load()!.persons).toEqual([]);
  });

  it('reads a draft that is not a plain object as no draft', () => {
    const data = stubLocalStorage();
    for (const stored of ['"text"', 'true', '42', '[]', 'null']) {
      data.set(STORAGE_KEYS.ALBUM_DATA, stored);
      data.set(STORAGE_KEYS.VIDEO_DATA, stored);
      data.set(STORAGE_KEYS.PUBLISHER_DATA, stored);
      expect(albumStorage.load()).toBeNull();
      expect(videoStorage.load()).toBeNull();
      expect(publisherStorage.load()).toBeNull();
    }
  });
});
