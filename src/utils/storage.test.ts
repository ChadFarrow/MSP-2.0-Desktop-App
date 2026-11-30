import { afterEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS, welcomeStorage } from './storage';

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
