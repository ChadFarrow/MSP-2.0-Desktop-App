import { afterEach, describe, expect, it, vi } from 'vitest';
import { albumStorage, knownFeedsStorage, publisherStorage, STORAGE_KEYS, welcomeStorage } from './storage';
import { createEmptyAlbum, createEmptyPublisherFeed, createEmptyTrack } from '../types/feed';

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

describe('welcomeStorage', () => {
  it('reports a first visit until markSeen() runs, then a returning one', () => {
    const data = stubLocalStorage();
    expect(welcomeStorage.hasSeen()).toBe(false);
    expect(welcomeStorage.markSeen()).toBe(true);
    expect(data.has(STORAGE_KEYS.WELCOME_SEEN)).toBe(true);
    expect(welcomeStorage.hasSeen()).toBe(true);
  });

  it('uses its own msp2- key, apart from the feed data', () => {
    expect(STORAGE_KEYS.WELCOME_SEEN).toBe('msp2-welcome-seen');
    expect(Object.values(STORAGE_KEYS).filter(k => k === STORAGE_KEYS.WELCOME_SEEN)).toHaveLength(1);
  });

  it('counts a browser that blocks storage as seen, so the modal does not show on every load', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new DOMException('denied', 'SecurityError'); },
      setItem: () => { throw new DOMException('denied', 'SecurityError'); },
      removeItem: () => {},
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(welcomeStorage.hasSeen()).toBe(true);
    expect(welcomeStorage.markSeen()).toBe(false);
  });
});

describe('knownFeedsStorage', () => {
  const feed = { podcastGuid: 'feed', title: 'Album', tracks: [{ guid: 'guid', title: 'Song' }] };

  it('gives back what it saved', () => {
    stubLocalStorage();
    expect(knownFeedsStorage.save([feed])).toBe(true);
    expect(knownFeedsStorage.load()).toEqual([feed]);
  });

  it('is empty for a browser from before it, and leaves the stored draft as it was', () => {
    const data = stubLocalStorage();
    const draft = { ...createEmptyAlbum(), title: 'Draft', tracks: [{ ...createEmptyTrack(1), guid: 'kept' }] };
    data.set(STORAGE_KEYS.ALBUM_DATA, JSON.stringify(draft));
    expect(knownFeedsStorage.load()).toEqual([]);
    expect(albumStorage.load()).toEqual(JSON.parse(JSON.stringify(draft)));
  });

  it('drops what is not a known feed', () => {
    const data = stubLocalStorage();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    data.set(STORAGE_KEYS.KNOWN_FEEDS, JSON.stringify([feed, null, { podcastGuid: 1 }, { ...feed, tracks: [null] }, { ...feed, tracks: 'x' }]));
    expect(knownFeedsStorage.load()).toEqual([feed]);
    for (const bad of ['{"a":1}', 'not json', '3']) {
      data.set(STORAGE_KEYS.KNOWN_FEEDS, bad);
      expect(knownFeedsStorage.load()).toEqual([]);
    }
  });
});

// A draft saved before 2026-12 holds MSP's old hyphen groups. The next load
// gives them their taxonomy names, so the next save writes those.
describe('the MSP split of a stored draft', () => {
  const old = { name: 'MSP 2.0', address: 'musicsideproject@getalby.com', split: 1, type: 'lnaddress' as const };
  const artist = { name: 'Artist', address: 'artist@example.com', split: 99, type: 'lnaddress' as const };
  const value = () => ({ ...createEmptyAlbum().value, recipients: [artist, old] });
  const moved = [artist, { ...old, address: 'chadf@musicsideproject.com' }];

  it('moves to the address of today, in the album and in a track', () => {
    stubLocalStorage();
    albumStorage.save({ ...createEmptyAlbum(), value: value(), tracks: [{ ...createEmptyTrack(1), value: value() }] });
    const album = albumStorage.load()!;
    expect(album.value.recipients).toEqual(moved);
    expect(album.tracks[0].value?.recipients).toEqual(moved);
  });

  it('moves to the address of today in a publisher feed', () => {
    stubLocalStorage();
    publisherStorage.save({ ...createEmptyPublisherFeed(), value: value() });
    expect(publisherStorage.load()!.value.recipients).toEqual(moved);
  });

  it('a damaged list of payees does not stop the load', () => {
    const data = stubLocalStorage();
    for (const recipients of [null, 'x', [null, 7, { name: 5, address: 6 }]]) {
      data.set(STORAGE_KEYS.ALBUM_DATA, JSON.stringify({ ...createEmptyAlbum(), value: { recipients } }));
      expect(albumStorage.load()!.value.recipients).toEqual(recipients);
    }
    data.set(STORAGE_KEYS.ALBUM_DATA, JSON.stringify({ ...createEmptyAlbum(), value: null }));
    expect(albumStorage.load()!.value).toBeNull();
  });
});

describe('person groups of a stored draft', () => {
  const oldPerson = (group: string, role: string) => ({ name: 'P', href: '', img: '', npub: '', roles: [{ group, role }] });

  it('renames the old hyphen groups of the album and its tracks, and keeps the rest as stored', () => {
    const data = stubLocalStorage();
    const draft = {
      ...createEmptyAlbum(),
      persons: [oldPerson('creative-direction', 'producer'), oldPerson('Cast', 'Host'), oldPerson('', '')],
      tracks: [{ ...createEmptyTrack(1), persons: [oldPerson('misc', 'intern')], overridePersons: true }]
    };
    data.set(STORAGE_KEYS.ALBUM_DATA, JSON.stringify(draft));
    const album = albumStorage.load()!;
    expect(album.persons.map(p => p.roles[0])).toEqual([
      { group: 'creative direction', role: 'producer' },
      { group: 'Cast', role: 'Host' },
      { group: '', role: '' }
    ]);
    expect(album.tracks[0].persons[0].roles[0]).toEqual({ group: 'misc.', role: 'intern' });
  });

  it('renames them in a publisher draft too', () => {
    const data = stubLocalStorage();
    const draft = { ...createEmptyPublisherFeed(), persons: [oldPerson('video-post-production', 'editor')] };
    data.set(STORAGE_KEYS.PUBLISHER_DATA, JSON.stringify(draft));
    expect(publisherStorage.load()!.persons[0].roles[0]).toEqual({ group: 'video post-production', role: 'editor' });
  });

  it('loads a draft whose roles are not well formed, instead of stopping the app', () => {
    const data = stubLocalStorage();
    const draft = {
      ...createEmptyAlbum(),
      persons: [
        { name: 'Number', roles: [{ group: 7, role: null }] },
        { name: 'Null role', roles: [null] },
        null,
        { name: 'Old number', group: 7, role: 8 }
      ]
    };
    data.set(STORAGE_KEYS.ALBUM_DATA, JSON.stringify(draft));
    const album = albumStorage.load()!;
    expect(album.persons.map(p => [p.name, p.roles])).toEqual([
      ['Number', [{ group: '', role: '' }]],
      ['Null role', [{ group: '', role: '' }]],
      ['Old number', [{ group: 'music', role: 'band' }]]
    ]);
  });

  it('migrates a person of the oldest format, which held one group and role', () => {
    const data = stubLocalStorage();
    const draft = { ...createEmptyAlbum(), persons: [{ name: 'Old', group: 'audio-production', role: 'audio engineer' }] };
    data.set(STORAGE_KEYS.ALBUM_DATA, JSON.stringify(draft));
    expect(albumStorage.load()!.persons[0].roles).toEqual([{ group: 'audio production', role: 'audio engineer' }]);
  });
});
