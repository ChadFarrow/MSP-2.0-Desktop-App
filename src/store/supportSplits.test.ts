import { describe, it, expect, vi } from 'vitest';

// feedStore reads localStorage at import time; node has none, and the Desktop fork's
// jsdom has one that cannot be replaced.
vi.hoisted(() => {
  if (!globalThis.localStorage) {
    globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} } as unknown as Storage;
  }
});

import { feedReducer, initialState } from './feedStore';
import type { FeedState } from './feedStore';
import { createEmptyAlbum, createEmptyPublisherFeed, createEmptyTrack, isCommunitySupport } from '../types/feed';
import type { ValueRecipient } from '../types/feed';

const makeState = (): FeedState => ({
  ...initialState,
  feedType: 'album',
  album: { ...createEmptyAlbum(), tracks: [createEmptyTrack(1)] }
});

describe('community support splits', () => {
  const payee = (address: string, split = 0): ValueRecipient => ({ name: 'Artist', address, split, type: 'lnaddress' });

  // The album, one track and a publisher feed each have their own recipient actions.
  const album = {
    start: makeState,
    add: (s: FeedState, r: ValueRecipient) => feedReducer(s, { type: 'ADD_RECIPIENT', payload: r }),
    update: (s: FeedState, index: number, r: ValueRecipient) => feedReducer(s, { type: 'UPDATE_RECIPIENT', payload: { index, recipient: r } }),
    remove: (s: FeedState, index: number) => feedReducer(s, { type: 'REMOVE_RECIPIENT', payload: index }),
    list: (s: FeedState) => s.album.value.recipients
  };
  const track = {
    start: makeState,
    add: (s: FeedState, r: ValueRecipient) => feedReducer(s, { type: 'ADD_TRACK_RECIPIENT', payload: { trackIndex: 0, recipient: r } }),
    update: (s: FeedState, recipientIndex: number, r: ValueRecipient) =>
      feedReducer(s, { type: 'UPDATE_TRACK_RECIPIENT', payload: { trackIndex: 0, recipientIndex, recipient: r } }),
    remove: (s: FeedState, recipientIndex: number) => feedReducer(s, { type: 'REMOVE_TRACK_RECIPIENT', payload: { trackIndex: 0, recipientIndex } }),
    list: (s: FeedState) => s.album.tracks[0].value?.recipients ?? []
  };
  const publisher = {
    start: (): FeedState => ({ ...makeState(), feedType: 'publisher', publisherFeed: createEmptyPublisherFeed() }),
    add: (s: FeedState, r: ValueRecipient) => feedReducer(s, { type: 'ADD_PUBLISHER_RECIPIENT', payload: r }),
    update: (s: FeedState, index: number, r: ValueRecipient) => feedReducer(s, { type: 'UPDATE_PUBLISHER_RECIPIENT', payload: { index, recipient: r } }),
    remove: (s: FeedState, index: number) => feedReducer(s, { type: 'REMOVE_PUBLISHER_RECIPIENT', payload: index }),
    list: (s: FeedState) => s.publisherFeed!.value.recipients
  };

  describe.each([['album', album], ['track', track], ['publisher', publisher]])('%s', (_name, on) => {
    const support = (s: FeedState) => on.list(s).filter(isCommunitySupport).map(r => r.name);
    const personalAt = (s: FeedState) => on.list(s).findIndex(r => !isCommunitySupport(r));

    it('joins the first personal payee', () => {
      const state = on.add(on.start(), payee('artist@example.com', 98));
      expect(support(state)).toEqual(['MSP 2.0', 'Podcastindex.org']);
    });

    it('stays one set when the address is cleared and typed again', () => {
      let state = on.add(on.start(), payee('artist@example.com', 98));
      state = on.update(state, personalAt(state), payee('', 98));
      state = on.update(state, personalAt(state), payee('new@example.com', 98));
      expect(support(state)).toEqual(['MSP 2.0', 'Podcastindex.org']);
      expect(on.list(state).reduce((sum, r) => sum + r.split, 0)).toBe(100);
    });

    it('stays one set when the payee is removed and another is added', () => {
      let state = on.add(on.start(), payee('artist@example.com', 98));
      state = on.remove(state, personalAt(state));
      state = on.add(state, payee('new@example.com', 98));
      expect(support(state)).toEqual(['MSP 2.0', 'Podcastindex.org']);
    });

    it('does not bring back a support split the artist removed', () => {
      let state = on.add(on.start(), payee('artist@example.com', 98));
      state = on.remove(state, on.list(state).findIndex(r => r.name === 'Podcastindex.org'));
      state = on.update(state, personalAt(state), payee('', 99));
      state = on.update(state, personalAt(state), payee('new@example.com', 99));
      expect(support(state)).toEqual(['MSP 2.0']);
    });
  });
});
