import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import type { EventTemplate } from 'nostr-tools/pure';
import type { NostrEvent } from '../types/nostr';
import { publishEventToRelays, queryEventsFromRelays, sendEvent } from './nostrRelay';
import { fetchNostrMusicTracks, fetchNostrProfile, loadAlbumByDTag } from './nostrSync';

// What each fake relay answers to one message of the client. Nothing leaves the process.
type Relay = (message: unknown[]) => unknown[][];
let relays: Record<string, Relay> = {};

class FakeSocket {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private listeners = new Set<(event: { data: string }) => void>();
  private url: string;
  constructor(url: string) {
    this.url = url;
    queueMicrotask(() => this.onopen?.());
  }
  addEventListener(_type: string, listener: (event: { data: string }) => void) { this.listeners.add(listener); }
  removeEventListener(_type: string, listener: (event: { data: string }) => void) { this.listeners.delete(listener); }
  send(text: string) {
    const answers = (relays[this.url] ?? (() => []))(JSON.parse(text));
    queueMicrotask(() => {
      for (const answer of answers) for (const listen of [...this.listeners]) listen({ data: JSON.stringify(answer) });
    });
  }
  close() {}
}

const URL = 'wss://relay.test';
const artist = generateSecretKey();
const artistPubkey = getPublicKey(artist);
const someoneElse = generateSecretKey();

const sign = (key: Uint8Array, overrides: Partial<EventTemplate> = {}): NostrEvent => {
  const { kind, pubkey, created_at, tags, content, id, sig } = finalizeEvent({ kind: 1, created_at: 1700000000, tags: [], content: '', ...overrides }, key);
  return { kind, pubkey, created_at, tags, content, id, sig };
};
const track = (key: Uint8Array, url: string, created_at = 1700000000) =>
  sign(key, { kind: 36787, created_at, tags: [['d', 'track-1'], ['title', 'Song'], ['url', url]] });

/** A relay that answers every REQ with these events, whatever the filter says. */
const serving = (...events: unknown[]): Relay => ([type, subscriptionId]) =>
  type === 'REQ' ? [...events.map(event => ['EVENT', subscriptionId, event]), ['EOSE', subscriptionId]] : [];

beforeEach(() => {
  relays = {};
  vi.stubGlobal('WebSocket', FakeSocket);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('publishing an event', () => {
  const event = sign(artist);
  const publishTo = async (...answers: unknown[][]) => {
    relays[URL] = () => answers;
    const { successCount, results } = await publishEventToRelays(event, [URL]);
    return { successCount, error: results[0].error };
  };

  it('counts a relay that accepts it', async () => {
    expect(await publishTo(['OK', event.id, true, ''])).toEqual({ successCount: 1, error: undefined });
  });

  it('does not count a relay that refuses it, and keeps the reason', async () => {
    expect(await publishTo(['OK', event.id, false, 'blocked: not on the list'])).toEqual({ successCount: 0, error: 'blocked: not on the list' });
  });

  it('waits past a NOTICE, an AUTH challenge and an answer about another event', async () => {
    const before = [['NOTICE', 'hello'], ['AUTH', 'challenge'], ['OK', 'f'.repeat(64), true, '']];
    expect((await publishTo(...before, ['OK', event.id, true, ''])).successCount).toBe(1);
    expect((await publishTo(...before, ['OK', event.id, false, 'auth-required: sign in']))).toEqual({ successCount: 0, error: 'auth-required: sign in' });
  });

  it('counts a relay that already has it', async () => {
    expect((await publishTo(['OK', event.id, false, 'duplicate: already have this event'])).successCount).toBe(1);
  });

  it('fails when the relay never confirms', async () => {
    relays[URL] = () => [['NOTICE', 'hello']];
    await expect(sendEvent(new WebSocket(URL), event, 20)).rejects.toThrow('did not confirm');
  });

  it('counts each relay by its own answer', async () => {
    relays['wss://yes.test'] = () => [['OK', event.id, true, '']];
    relays['wss://no.test'] = () => [['OK', event.id, false, 'rate-limited: slow down']];
    const { successCount, results } = await publishEventToRelays(event, ['wss://yes.test', 'wss://no.test']);
    expect(successCount).toBe(1);
    expect(results.map(r => r.success)).toEqual([true, false]);
  });
});

describe('reading events', () => {
  // Compared as JSON: nostr-tools marks a checked event with a symbol
  const query = async () =>
    JSON.parse(JSON.stringify(await queryEventsFromRelays({ kinds: [36787], authors: [artistPubkey] }, [URL])));

  it('returns the events that fit the filter', async () => {
    const event = track(artist, 'https://example.com/a.mp3');
    relays[URL] = serving(event);
    expect(await query()).toEqual([event]);
  });

  it('drops an event of another author, of another kind, or with a changed or missing signature', async () => {
    const good = track(artist, 'https://example.com/a.mp3');
    relays[URL] = serving(
      track(someoneElse, 'https://example.com/b.mp3'),
      sign(artist, { kind: 1 }),
      { ...good, tags: [...good.tags, ['zap', 'other@example.com', '100']] },
      { ...good, id: 'a'.repeat(64) },
      { ...good, sig: undefined },
      null,
      good
    );
    expect(await query()).toEqual([good]);
  });

  it('imports only the artist\'s own tracks, also when a relay sends a newer one', async () => {
    const own = track(artist, 'https://example.com/own.mp3');
    const changed = { ...own, created_at: 1800000001, tags: [['d', 'track-1'], ['title', 'Song'], ['url', 'https://example.com/changed.mp3']] };
    relays[URL] = serving(own, track(someoneElse, 'https://example.com/other.mp3', 1800000000), changed);
    const { tracks } = await fetchNostrMusicTracks(artistPubkey, [URL]);
    expect(tracks.map(t => t.url)).toEqual(['https://example.com/own.mp3']);
  });

  it('reads a profile only from its owner', async () => {
    relays[URL] = serving(
      sign(artist, { kind: 0, content: '{"lud16":"artist@example.com"}' }),
      sign(someoneElse, { kind: 0, created_at: 1800000000, content: '{"lud16":"other@example.com"}' })
    );
    expect(await fetchNostrProfile(artistPubkey, [URL])).toEqual({ lud16: 'artist@example.com' });
  });

  it('loads a saved album only from the asked d tag and author', async () => {
    const saved = (key: Uint8Array, d: string, title: string, created_at: number) =>
      sign(key, { kind: 30054, created_at, tags: [['d', d]], content: `<rss version="2.0"><channel><title>${title}</title></channel></rss>` });
    relays[URL] = serving(saved(artist, 'guid-1', 'Mine', 1), saved(artist, 'guid-2', 'Other album', 2), saved(someoneElse, 'guid-1', 'Not mine', 3));
    expect((await loadAlbumByDTag('guid-1', artistPubkey, [URL])).album?.title).toBe('Mine');
  });
});
