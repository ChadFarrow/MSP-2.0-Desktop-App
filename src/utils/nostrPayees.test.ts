import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { NostrEvent } from '../types/nostr';
import { createEmptyAlbum, createEmptyTrack, createSupportRecipients, isCommunitySupport, type Album, type ValueRecipient } from '../types/feed';

const published: NostrEvent[] = [];
const profiles: Record<string, unknown> = {};
const relaysAsked: string[] = [];

// feedStore reads its first state from localStorage when it loads
vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
});

// The relay layer is replaced: a publish is recorded, and a profile is read from `profiles`.
vi.mock('./nostrRelay', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./nostrRelay')>()),
  publishEventToRelays: vi.fn(async (event: NostrEvent) => {
    published.push(event);
    return { successCount: 1, results: [] };
  }),
  connectRelay: vi.fn(async () => ({ close() {} })),
  requestEvents: vi.fn(async (_ws: unknown, filter: { authors: string[] }) => {
    relaysAsked.push(filter.authors[0]);
    const profile = profiles[filter.authors[0]];
    return profile === undefined ? [] : [{ created_at: 1, content: JSON.stringify(profile) }];
  }),
}));
vi.mock('./nostrSigner', () => ({
  hasSigner: () => true,
  getPublicKeyWithTimeout: async () => 'f'.repeat(64),
  signEventWithTimeout: async (event: NostrEvent) => ({ ...event, id: event.tags[0][1] }),
}));

import { publishNostrMusicTracks } from './nostrSync';
import { convertNostrMusicToAlbum, parseNostrMusicEvent } from './nostrMusicConverter';
import { getValueRecipientErrors } from './valueValidation';
import { getSaveBlockers } from './feedChecks';
import { feedReducer, type FeedState } from '../store/feedStore';

const KEY = 'a'.repeat(64);
const OTHER_KEY = 'b'.repeat(64);
const pays = (name: string, address: string, split: number): ValueRecipient => ({ name, address, split, type: 'lnaddress' });

beforeEach(() => {
  published.length = 0;
  relaysAsked.length = 0;
  for (const key of Object.keys(profiles)) delete profiles[key];
});

const toAlbum = (events: NostrEvent[]): Promise<Album> =>
  convertNostrMusicToAlbum({ albumName: 'Album', artist: 'Artist', tracks: events.map(e => parseNostrMusicEvent(e)!) });

const event = (d: string, ...zaps: string[][]): NostrEvent => ({
  id: d, kind: 36787, pubkey: 'f'.repeat(64), created_at: 1, content: '',
  tags: [['d', d], ['title', d], ['url', `https://example.com/${d}.mp3`], ...zaps.map(zap => ['zap', ...zap])]
});

/** What each payee gets, by address. */
const paid = (recipients: ValueRecipient[]) => recipients.map(r => [r.address, r.split]);

describe('an album published to Nostr Music and imported again', () => {
  const publishAndImport = async (album: Album) => {
    const result = await publishNostrMusicTracks(album);
    expect(result.publishedCount).toBe(album.tracks.length);
    return toAlbum(published.filter(e => e.kind === 36787));
  };

  it('pays the same addresses the same splits', async () => {
    const album = createEmptyAlbum();
    album.value.recipients = [pays('Artist', 'artist@example.com', 98), ...createSupportRecipients()];
    album.tracks = [{ ...createEmptyTrack(1), title: 'One', enclosureUrl: 'https://example.com/1.mp3' }];
    const back = await publishAndImport(album);
    expect(paid(back.value.recipients)).toEqual(paid(album.value.recipients));
    expect(back.value.recipients.every(r => r.type === 'lnaddress' && !r.customKey && !r.customValue)).toBe(true);
    expect(back.value.recipients.filter(isCommunitySupport)).toHaveLength(2);
    expect(back.tracks[0].overrideValue).toBeFalsy();
    expect(relaysAsked).toEqual([]);
  });

  it('keeps a track that splits differently between the same payees', async () => {
    const album = createEmptyAlbum();
    const split = (a: number, b: number) => [pays('A', 'a@example.com', a), pays('B', 'b@example.com', b)];
    album.value.recipients = split(50, 50);
    album.tracks = [1, 2].map(n => ({ ...createEmptyTrack(n), title: `T${n}`, enclosureUrl: `https://example.com/${n}.mp3` }));
    album.tracks[1].overrideValue = true;
    album.tracks[1].value = { ...album.value, recipients: split(90, 10) };
    const back = await publishAndImport(album);
    expect(paid(back.value.recipients)).toEqual([['a@example.com', 50], ['b@example.com', 50]]);
    expect(back.tracks[0].overrideValue).toBeFalsy();
    expect(back.tracks[1].overrideValue).toBe(true);
    expect(paid(back.tracks[1].value!.recipients)).toEqual([['a@example.com', 90], ['b@example.com', 10]]);
  });
});

describe('a zap tag with an old MSP address', () => {
  it('pays MSP at the address of today; chadf@getalby.com has no name there, so it stays a payee', async () => {
    const album = await toAlbum([event('one', ['artist@example.com', '98'], ['musicsideproject@getalby.com', '1'], ['chadf@getalby.com', '1'])]);
    expect(album.value.recipients).toEqual([
      pays('artist@example.com', 'artist@example.com', 98), pays('MSP 2.0', 'chadf@musicsideproject.com', 1), pays('chadf@getalby.com', 'chadf@getalby.com', 1)
    ]);
  });
});

describe('an album with the old MSP address on one track and the new one on the next', () => {
  it('has one MSP payee, and no track with a split of its own', async () => {
    const artist = ['artist@example.com', '99'];
    const album = await toAlbum([event('one', artist, ['musicsideproject@getalby.com', '1']), event('two', artist, ['chadf@musicsideproject.com', '1'])]);
    expect(paid(album.value.recipients)).toEqual([['artist@example.com', 99], ['chadf@musicsideproject.com', 1]]);
    expect(album.tracks.some(t => t.overrideValue)).toBe(false);
  });
});

describe('a zap tag with a Nostr key', () => {
  it('pays the Lightning address of the profile', async () => {
    profiles[KEY] = { name: 'drummer', display_name: 'The Drummer', lud16: ' drummer@example.com ' };
    const album = await toAlbum([event('one', [KEY, 'wss://relay.example', '100'])]);
    expect(album.value.recipients).toEqual([pays('The Drummer', 'drummer@example.com', 100)]);
    expect(getValueRecipientErrors(album.value.recipients, 'Value recipient')).toEqual([]);
  });

  it('stays the address when the profile names none, and the Save check asks for one', async () => {
    profiles[KEY] = { name: 'drummer' };
    profiles[OTHER_KEY] = { name: { not: 'text' }, lud16: 'not an address' };
    const album = await toAlbum([event('one', [KEY, 'wss://relay.example', '60'], [OTHER_KEY, 'wss://relay.example', '40'])]);
    expect(album.value.recipients).toEqual([
      { ...pays('drummer', KEY, 60), type: 'node' }, { ...pays('bbbbbbbb...', OTHER_KEY, 40), type: 'node' }
    ]);
    const asked = (target: 'publish' | 'nostrMusic') =>
      getSaveBlockers({ feedType: 'album', album, publisherFeed: null }, target).filter(i => i.area === 'value').map(i => i.saveLabel);
    expect(asked('publish')).toEqual([
      'Value recipient "drummer" needs a Lightning address (it has a Nostr key)',
      'Value recipient "bbbbbbbb..." needs a Lightning address (it has a Nostr key)'
    ]);
    // Nostr Music pays a key, so an imported album can go back there as it is.
    expect(asked('nostrMusic')).toEqual([]);
    published.length = 0;
    await publishNostrMusicTracks(album);
    expect(published.find(e => e.kind === 36787)!.tags.filter(t => t[0] === 'zap').map(t => [t[1], t[3]])).toEqual([[KEY, '60'], [OTHER_KEY, '40']]);
  });

  it('stays a payee in the editor, and brings no support split with it', async () => {
    const album = await toAlbum([event('one', [KEY, 'wss://relay.example', '60'], [OTHER_KEY, 'wss://relay.example', '40'])]);
    const state = { feedType: 'album', album } as unknown as FeedState;
    const splits = (next: FeedState) => paid(next.album.value.recipients);
    expect(splits(feedReducer(state, { type: 'ADD_RECIPIENT', payload: pays('New', 'new@example.com', 10) })))
      .toEqual([[KEY, 60], [OTHER_KEY, 40], ['new@example.com', 10]]);
    const recipient = { ...album.value.recipients[1], address: 'bass@example.com' };
    expect(splits(feedReducer(state, { type: 'UPDATE_RECIPIENT', payload: { index: 1, recipient } })))
      .toEqual([[KEY, 60], ['bass@example.com', 40]]);
  });

  it('asks for each profile once for the whole album', async () => {
    profiles[KEY] = { lud16: 'drummer@example.com' };
    const zap = [KEY, 'wss://relay.example', '100'];
    await toAlbum([event('one', zap)]);
    const forOneTrack = relaysAsked.length;
    relaysAsked.length = 0;
    const album = await toAlbum([event('one', zap), event('two', zap), event('three', zap)]);
    expect(relaysAsked).toHaveLength(forOneTrack);
    expect(album.tracks.some(t => t.overrideValue)).toBe(false);
  });
});

describe('reading zap tags', () => {
  const zapsOf = (...zap: string[]) => parseNostrMusicEvent(event('one', zap))!.zapSplits;

  it('reads an address with and without a relay', () => {
    expect(zapsOf('a@example.com', '70')).toEqual([{ pubkey: 'a@example.com', relay: undefined, splitPercentage: 70 }]);
    expect(zapsOf('a@example.com', 'wss://relay.example', '70')).toEqual([{ pubkey: 'a@example.com', relay: 'wss://relay.example', splitPercentage: 70 }]);
  });

  it('reads a key with its relay, and drops a key with no weight', () => {
    expect(zapsOf(KEY, 'wss://relay.example', '30')).toEqual([{ pubkey: KEY, relay: 'wss://relay.example', splitPercentage: 30 }]);
    expect(zapsOf(KEY, 'wss://relay.example')).toEqual([]);
  });
});
