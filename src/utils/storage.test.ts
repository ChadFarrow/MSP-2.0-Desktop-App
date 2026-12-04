import { afterEach, describe, expect, it, vi } from 'vitest';
import { albumStorage, knownFeedsStorage, STORAGE_KEYS, welcomeStorage } from './storage';
import { createEmptyAlbum, createEmptyTrack } from '../types/feed';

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
