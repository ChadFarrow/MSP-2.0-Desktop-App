import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FEED_UPDATES, type FeedUpdate } from '../data/feedUpdates';
import { createEmptyAlbum, createEmptyPublisherFeed, createEmptyVideoAlbum } from '../types/feed';
import type { Album } from '../types/feed';
import {
  FEED_FORMAT_VERSION,
  MSP_GENERATOR,
  feedUpdatesKey,
  feedUpdatesSeenStorage,
  pendingFeedUpdates,
  readFeedFormat,
} from './feedFormat';
import { generateRssFeed } from './xmlGenerator';
import { parseRssFeed } from './xmlParser';

const OLD_MSP = 'MSP 2.0 - Music Side Project Studio';

const update = (over: Partial<FeedUpdate> & Pick<FeedUpdate, 'version'>): FeedUpdate => ({
  date: '2026-12-10',
  kind: 'action',
  feedTypes: ['album', 'video', 'publisher'],
  title: `Change ${over.version}`,
  what: 'Do the thing.',
  inFeed: ['<podcast:thing> is new.'],
  target: 'some-field',
  ...over,
});

const albumWith = (generator: string): Album => ({ ...createEmptyAlbum(), generator });

describe('the feed update list', () => {
  it('has unique versions in ascending order, starting at 1', () => {
    const versions = FEED_UPDATES.map(u => u.version);
    expect(versions[0]).toBe(1);
    versions.forEach((v, i) => {
      expect(Number.isInteger(v)).toBe(true);
      if (i > 0) expect(v).toBeGreaterThan(versions[i - 1]);
    });
  });

  it('gives each entry a date, a title, a text and a feed mode', () => {
    for (const u of FEED_UPDATES) {
      expect(u.date, `version ${u.version}`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(u.title.trim(), `version ${u.version}`).not.toBe('');
      expect(u.what.trim(), `version ${u.version}`).not.toBe('');
      expect(u.feedTypes.length, `version ${u.version}`).toBeGreaterThan(0);
    }
  });

  // An 'action' button with no element to show does nothing. The id must be in
  // a component, as id="..." or id: '...'; a dynamic id needs a literal too.
  it('gives each action entry a target that a component renders', () => {
    const sources: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (path.endsWith('.tsx')) sources.push(readFileSync(path, 'utf8'));
      }
    };
    walk(join(__dirname, '..'));
    for (const u of FEED_UPDATES.filter(e => e.kind === 'action')) {
      expect(u.target, `version ${u.version} has no target`).toBeTruthy();
      const found = sources.some(s => s.includes(`id="${u.target}"`) || s.includes(`'${u.target}'`));
      expect(found, `no component renders id "${u.target}" (version ${u.version})`).toBe(true);
    }
  });

  it('stamps the newest version', () => {
    expect(FEED_FORMAT_VERSION).toBe(FEED_UPDATES[FEED_UPDATES.length - 1].version);
    expect(MSP_GENERATOR).toBe(`${OLD_MSP} (feed format ${FEED_FORMAT_VERSION})`);
  });
});

describe('readFeedFormat', () => {
  it('reads the number of a stamped MSP feed', () => {
    expect(readFeedFormat(`${OLD_MSP} (feed format 7)`)).toBe(7);
    expect(readFeedFormat(MSP_GENERATOR)).toBe(FEED_FORMAT_VERSION);
  });

  it('reads an MSP feed from before the stamp as format 0', () => {
    expect(readFeedFormat(OLD_MSP)).toBe(0);
    expect(readFeedFormat('MSP 2.0')).toBe(0);
    expect(readFeedFormat(`  ${OLD_MSP}  `)).toBe(0);
  });

  it('reads another tool, or no generator, as not MSP', () => {
    expect(readFeedFormat('Wavlake')).toBeNull();
    expect(readFeedFormat('RSS Blue v1.0')).toBeNull();
    expect(readFeedFormat('')).toBeNull();
    expect(readFeedFormat(undefined)).toBeNull();
    // A damaged stored draft: never a throw, which would blank the app.
    expect(readFeedFormat(42)).toBeNull();
    expect(readFeedFormat({ text: 'MSP 2.0' })).toBeNull();
    expect(readFeedFormat(null)).toBeNull();
    // Only MSP's own name at the start counts.
    expect(readFeedFormat('Made with not MSP 2.0 (feed format 3)')).toBeNull();
  });
});

describe('the generator stamp through XML', () => {
  it('writes the current stamp, whatever generator the feed came in with', () => {
    const xml = generateRssFeed(albumWith('Wavlake'));
    expect(xml).toContain(`<generator>${MSP_GENERATOR}</generator>`);
    expect(xml).not.toContain('Wavlake');
  });

  it('keeps the generator an imported feed has, so the editor can read its format', () => {
    const oldXml = generateRssFeed(createEmptyAlbum()).replace(MSP_GENERATOR, OLD_MSP);
    expect(parseRssFeed(oldXml).generator).toBe(OLD_MSP);
    const otherXml = generateRssFeed(createEmptyAlbum()).replace(MSP_GENERATOR, 'Wavlake');
    expect(parseRssFeed(otherXml).generator).toBe('Wavlake');
  });

  it('reads a feed with no generator as "", not as MSP', () => {
    const xml = generateRssFeed(createEmptyAlbum()).replace(/\s*<generator>[^<]*<\/generator>/, '');
    const album = parseRssFeed(xml);
    expect(album.generator).toBe('');
    expect(readFeedFormat(album.generator)).toBeNull();
  });

  it('starts every new feed at the current format', () => {
    for (const feed of [createEmptyAlbum(), createEmptyVideoAlbum(), createEmptyPublisherFeed()]) {
      expect(feed.generator).toBe(MSP_GENERATOR);
    }
  });
});

describe('pendingFeedUpdates', () => {
  const list = [
    update({ version: 1, kind: 'auto' }),
    update({ version: 2 }),
    update({ version: 3, kind: 'auto' }),
    update({ version: 4, feedTypes: ['publisher'] }),
  ];

  it('shows nothing for a new feed at the current format', () => {
    expect(pendingFeedUpdates('album', albumWith(`${OLD_MSP} (feed format 4)`), {}, list))
      .toEqual({ action: [], auto: [] });
  });

  it('shows nothing for a damaged draft whose generator is not text', () => {
    const damaged = { ...createEmptyAlbum(), generator: 7 } as unknown as Album;
    expect(pendingFeedUpdates('album', damaged, {}, list)).toEqual({ action: [], auto: [] });
  });

  it('shows nothing for a feed another tool made, or no feed', () => {
    expect(pendingFeedUpdates('album', albumWith('Wavlake'), {}, list)).toEqual({ action: [], auto: [] });
    expect(pendingFeedUpdates('album', albumWith(''), {}, list)).toEqual({ action: [], auto: [] });
    expect(pendingFeedUpdates('album', null, {}, list)).toEqual({ action: [], auto: [] });
  });

  it('lists every change for the mode to an MSP feed from before the stamp', () => {
    const result = pendingFeedUpdates('album', albumWith(OLD_MSP), {}, list);
    expect(result.action.map(u => u.version)).toEqual([2]);
    expect(result.auto.map(u => u.version)).toEqual([1, 3]);
  });

  it('lists only the changes after the feed format', () => {
    const result = pendingFeedUpdates('publisher', { ...createEmptyPublisherFeed(), generator: `${OLD_MSP} (feed format 2)` }, {}, list);
    expect(result.action.map(u => u.version)).toEqual([4]);
    expect(result.auto.map(u => u.version)).toEqual([3]);
  });

  it('never shows the banner for auto changes alone', () => {
    const autoOnly = [update({ version: 1, kind: 'auto' }), update({ version: 2, kind: 'auto' })];
    expect(pendingFeedUpdates('album', albumWith(OLD_MSP), {}, autoOnly)).toEqual({ action: [], auto: [] });
  });

  it('skips what the artist already dismissed for this feed', () => {
    const result = pendingFeedUpdates('album', albumWith(OLD_MSP), { seenVersion: 2 }, list);
    expect(result).toEqual({ action: [], auto: [] });
    const later = pendingFeedUpdates('publisher', { ...createEmptyPublisherFeed(), generator: OLD_MSP }, { seenVersion: 2 }, list);
    expect(later.action.map(u => u.version)).toEqual([4]);
  });

  it('hides an entry the feed already has what it asks for', () => {
    const withApplies = [update({ version: 1, applies: feed => feed.link === '' })];
    expect(pendingFeedUpdates('album', albumWith(OLD_MSP), {}, withApplies).action).toHaveLength(1);
    expect(pendingFeedUpdates('album', { ...albumWith(OLD_MSP), link: 'https://example.com' }, {}, withApplies).action).toHaveLength(0);
  });

  it('shows a beta entry only while Beta Features are on', () => {
    const beta = [update({ version: 1, beta: true })];
    expect(pendingFeedUpdates('album', albumWith(OLD_MSP), {}, beta).action).toHaveLength(0);
    expect(pendingFeedUpdates('album', albumWith(OLD_MSP), { showBeta: true }, beta).action).toHaveLength(1);
  });
});

describe('feedUpdatesSeenStorage', () => {
  let store: Record<string, string>;
  beforeEach(() => {
    store = {};
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => (k in store ? store[k] : null),
      setItem: (k: string, v: string) => { store[k] = v; },
      removeItem: (k: string) => { delete store[k]; },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps one dismissed format per feed', () => {
    const a = feedUpdatesKey('album', { ...createEmptyAlbum(), podcastGuid: 'a' });
    const b = feedUpdatesKey('publisher', { ...createEmptyPublisherFeed(), podcastGuid: 'a' });
    expect(a).not.toBe(b);
    expect(feedUpdatesSeenStorage.get(a)).toBe(0);
    feedUpdatesSeenStorage.set(a, 3);
    feedUpdatesSeenStorage.set(b, 5);
    expect(feedUpdatesSeenStorage.get(a)).toBe(3);
    expect(feedUpdatesSeenStorage.get(b)).toBe(5);
  });

  it('reads damaged storage as nothing dismissed', () => {
    store['msp2-feed-updates-seen'] = 'not json';
    expect(feedUpdatesSeenStorage.get('album:x')).toBe(0);
    store['msp2-feed-updates-seen'] = '[1,2]';
    expect(feedUpdatesSeenStorage.get('album:x')).toBe(0);
    store['msp2-feed-updates-seen'] = '{"album:x":"3"}';
    expect(feedUpdatesSeenStorage.get('album:x')).toBe(0);
  });

  it('does not throw when storage is blocked', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
    });
    expect(feedUpdatesSeenStorage.get('album:x')).toBe(0);
    expect(() => feedUpdatesSeenStorage.set('album:x', 1)).not.toThrow();
  });
});
