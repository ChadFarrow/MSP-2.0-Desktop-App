import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { feedReducer, emptyFeedCheck, activeLocalFile } from './feedStore';
import type { FeedState, FeedAction } from './feedStore';
import type { Album, AlternateEnclosure } from '../types/feed';
import type { FeedIssue } from '../utils/feedChecks';
import { LINK_CHECK_LIMIT } from '../utils/linkCheck';
import { trackOrderIssue } from '../utils/trackOrder';
import {
  createEmptyAlbum,
  createEmptyTrack,
  createEmptyPerson,
  createEmptyRecipient,
  createEmptyFunding,
  createEmptyPublisherFeed,
  createEmptyRemoteItem,
  createEmptyVideoAlbum,
  createSupportRecipients,
} from '../types/feed';

// Mock storage modules that feedReducer calls
vi.mock('../utils/storage', () => ({
  albumStorage: { load: () => null, save: vi.fn() },
  videoStorage: { load: () => null, save: vi.fn() },
  publisherStorage: { load: () => null, save: vi.fn() },
  feedTypeStorage: { load: () => 'album' as const, save: vi.fn() },
}));

vi.mock('../utils/desktopStorage', () => ({
  saveToDesktop: vi.fn(),
  loadFromDesktop: vi.fn(),
  DESKTOP_KEYS: {},
}));

vi.mock('../utils/api', () => ({
  isTauri: () => false,
  apiFetch: vi.fn(),
}));

vi.mock('../utils/hostedFeed', () => ({
  hydrateHostedCredentials: vi.fn(),
}));

vi.mock('../utils/nostr', () => ({
  hydrateNostrUser: vi.fn(),
}));

function makeState(overrides?: Partial<FeedState>): FeedState {
  return {
    feedType: 'album',
    album: createEmptyAlbum(),
    videoFeed: null,
    publisherFeed: null,
    isDirty: false,
    publisherFeedInstance: 0,
    feedCheck: emptyFeedCheck(),
    ...overrides,
  };
}

describe('feedReducer', () => {
  let state: FeedState;

  beforeEach(() => {
    state = makeState();
  });

  // --- Album CRUD ---
  describe('Album CRUD', () => {
    it('SET_ALBUM replaces album and sets feedType to album', () => {
      const album = createEmptyAlbum();
      album.title = 'New Album';
      const next = feedReducer(state, { type: 'SET_ALBUM', payload: album });
      expect(next.album.title).toBe('New Album');
      expect(next.feedType).toBe('album');
      expect(next.isDirty).toBe(false);
    });

    it('UPDATE_ALBUM merges partial data and sets isDirty', () => {
      const next = feedReducer(state, { type: 'UPDATE_ALBUM', payload: { title: 'Updated' } });
      expect(next.album.title).toBe('Updated');
      expect(next.isDirty).toBe(true);
    });

    it('UPDATE_ALBUM works on video feed when feedType is video', () => {
      const videoState = makeState({
        feedType: 'video',
        videoFeed: createEmptyVideoAlbum(),
      });
      const next = feedReducer(videoState, { type: 'UPDATE_ALBUM', payload: { title: 'Video Title' } });
      expect(next.videoFeed?.title).toBe('Video Title');
      expect(next.isDirty).toBe(true);
    });
  });

  // --- Person management ---
  describe('Person management', () => {
    it('ADD_PERSON adds a default empty person', () => {
      const next = feedReducer(state, { type: 'ADD_PERSON' });
      expect(next.album.persons).toHaveLength(1);
      expect(next.album.persons[0].name).toBe('');
      expect(next.album.persons[0].roles).toHaveLength(1);
    });

    it('ADD_PERSON adds a custom person', () => {
      const person = { ...createEmptyPerson(), name: 'Alice' };
      const next = feedReducer(state, { type: 'ADD_PERSON', payload: person });
      expect(next.album.persons[0].name).toBe('Alice');
    });

    it('UPDATE_PERSON updates person at index', () => {
      const s = makeState();
      s.album.persons = [createEmptyPerson()];
      const updated = { ...s.album.persons[0], name: 'Bob' };
      const next = feedReducer(s, { type: 'UPDATE_PERSON', payload: { index: 0, person: updated } });
      expect(next.album.persons[0].name).toBe('Bob');
    });

    it('REMOVE_PERSON removes person at index', () => {
      const s = makeState();
      s.album.persons = [createEmptyPerson(), { ...createEmptyPerson(), name: 'Keep' }];
      const next = feedReducer(s, { type: 'REMOVE_PERSON', payload: 0 });
      expect(next.album.persons).toHaveLength(1);
      expect(next.album.persons[0].name).toBe('Keep');
    });

    it('ADD_PERSON_ROLE adds a role to a person', () => {
      const s = makeState();
      s.album.persons = [createEmptyPerson()];
      const next = feedReducer(s, {
        type: 'ADD_PERSON_ROLE',
        payload: { personIndex: 0, role: { group: 'cast', role: 'host' } },
      });
      expect(next.album.persons[0].roles).toHaveLength(2);
      expect(next.album.persons[0].roles[1]).toEqual({ group: 'cast', role: 'host' });
    });

    it('UPDATE_PERSON_ROLE updates a specific role', () => {
      const s = makeState();
      s.album.persons = [createEmptyPerson()];
      const next = feedReducer(s, {
        type: 'UPDATE_PERSON_ROLE',
        payload: { personIndex: 0, roleIndex: 0, role: { group: 'writing', role: 'songwriter' } },
      });
      expect(next.album.persons[0].roles[0]).toEqual({ group: 'writing', role: 'songwriter' });
    });

    it('REMOVE_PERSON_ROLE removes a role (only if >1 remain)', () => {
      const s = makeState();
      const person = createEmptyPerson();
      person.roles.push({ group: 'cast', role: 'host' });
      s.album.persons = [person];
      const next = feedReducer(s, {
        type: 'REMOVE_PERSON_ROLE',
        payload: { personIndex: 0, roleIndex: 0 },
      });
      expect(next.album.persons[0].roles).toHaveLength(1);
      expect(next.album.persons[0].roles[0]).toEqual({ group: 'cast', role: 'host' });
    });

    it('REMOVE_PERSON_ROLE does not remove last role', () => {
      const s = makeState();
      s.album.persons = [createEmptyPerson()]; // only 1 role
      const next = feedReducer(s, {
        type: 'REMOVE_PERSON_ROLE',
        payload: { personIndex: 0, roleIndex: 0 },
      });
      expect(next.album.persons[0].roles).toHaveLength(1);
    });
  });

  // --- Recipient management ---
  describe('Recipient management', () => {
    it('ADD_RECIPIENT adds an empty recipient', () => {
      const next = feedReducer(state, { type: 'ADD_RECIPIENT' });
      // Should have original empty + new empty
      expect(next.album.value.recipients.length).toBeGreaterThanOrEqual(1);
    });

    it('ADD_RECIPIENT with address auto-adds community support recipients', () => {
      const s = makeState();
      s.album.value.recipients = []; // start empty
      const recipient = { ...createEmptyRecipient(), name: 'Artist', address: 'artist@getalby.com', split: 90 };
      const next = feedReducer(s, { type: 'ADD_RECIPIENT', payload: recipient });
      // Should have: artist + MSP 2.0 + Podcastindex.org
      expect(next.album.value.recipients).toHaveLength(3);
      expect(next.album.value.recipients[0].name).toBe('Artist');
      expect(next.album.value.recipients[1].name).toBe('MSP 2.0');
      expect(next.album.value.recipients[2].name).toBe('Podcastindex.org');
    });

    it('ADD_RECIPIENT does not re-add support recipients if user already has them', () => {
      const s = makeState();
      const support = createSupportRecipients();
      s.album.value.recipients = [
        { ...createEmptyRecipient(), name: 'Existing', address: 'existing@test.com', split: 50 },
        ...support,
      ];
      const newR = { ...createEmptyRecipient(), name: 'Another', address: 'another@test.com', split: 30 };
      const next = feedReducer(s, { type: 'ADD_RECIPIENT', payload: newR });
      // Should not duplicate support recipients
      const supportCount = next.album.value.recipients.filter(r => r.name === 'MSP 2.0').length;
      expect(supportCount).toBe(1);
    });

    it('UPDATE_RECIPIENT updates recipient at index', () => {
      const s = makeState();
      s.album.value.recipients = [createEmptyRecipient()];
      const updated = { ...createEmptyRecipient(), name: 'Updated', address: 'test@test.com', split: 50 };
      const next = feedReducer(s, { type: 'UPDATE_RECIPIENT', payload: { index: 0, recipient: updated } });
      expect(next.album.value.recipients[0].name).toBe('Updated');
    });

    it('UPDATE_RECIPIENT auto-adds support when first address is filled', () => {
      const s = makeState();
      s.album.value.recipients = [createEmptyRecipient()];
      const updated = { ...createEmptyRecipient(), name: 'Artist', address: 'artist@getalby.com', split: 90 };
      const next = feedReducer(s, { type: 'UPDATE_RECIPIENT', payload: { index: 0, recipient: updated } });
      expect(next.album.value.recipients.length).toBeGreaterThanOrEqual(3);
    });

    it('REMOVE_RECIPIENT removes recipient at index', () => {
      const s = makeState();
      s.album.value.recipients = [
        { ...createEmptyRecipient(), name: 'A', address: 'a@test.com' },
        { ...createEmptyRecipient(), name: 'B', address: 'b@test.com' },
      ];
      const next = feedReducer(s, { type: 'REMOVE_RECIPIENT', payload: 0 });
      expect(next.album.value.recipients).toHaveLength(1);
      expect(next.album.value.recipients[0].name).toBe('B');
    });
  });

  // --- Track management ---
  describe('Track management', () => {
    it('ADD_TRACK adds a default track with correct number', () => {
      const next = feedReducer(state, { type: 'ADD_TRACK' });
      expect(next.album.tracks).toHaveLength(2);
      expect(next.album.tracks[1].trackNumber).toBe(2);
    });

    it('ADD_TRACK adds a custom track', () => {
      const track = createEmptyTrack(5);
      track.title = 'Custom Track';
      const next = feedReducer(state, { type: 'ADD_TRACK', payload: track });
      expect(next.album.tracks[1].title).toBe('Custom Track');
    });

    it('UPDATE_TRACK updates track at index', () => {
      const next = feedReducer(state, {
        type: 'UPDATE_TRACK',
        payload: { index: 0, track: { title: 'New Title' } },
      });
      expect(next.album.tracks[0].title).toBe('New Title');
    });

    it('REMOVE_TRACK removes track and renumbers', () => {
      const s = makeState();
      s.album.tracks = [createEmptyTrack(1), createEmptyTrack(2), createEmptyTrack(3)];
      s.album.tracks[0].title = 'First';
      s.album.tracks[1].title = 'Second';
      s.album.tracks[2].title = 'Third';
      const next = feedReducer(s, { type: 'REMOVE_TRACK', payload: 1 });
      expect(next.album.tracks).toHaveLength(2);
      expect(next.album.tracks[0].title).toBe('First');
      expect(next.album.tracks[1].title).toBe('Third');
      expect(next.album.tracks[0].trackNumber).toBe(1);
      expect(next.album.tracks[1].trackNumber).toBe(2);
    });

    it('REORDER_TRACKS moves track and renumbers', () => {
      const s = makeState();
      s.album.tracks = [createEmptyTrack(1), createEmptyTrack(2), createEmptyTrack(3)];
      s.album.tracks[0].title = 'A';
      s.album.tracks[1].title = 'B';
      s.album.tracks[2].title = 'C';
      const next = feedReducer(s, { type: 'REORDER_TRACKS', payload: { fromIndex: 0, toIndex: 2 } });
      expect(next.album.tracks[0].title).toBe('B');
      expect(next.album.tracks[1].title).toBe('C');
      expect(next.album.tracks[2].title).toBe('A');
      // Track numbers and episodes should be renumbered
      expect(next.album.tracks[0].trackNumber).toBe(1);
      expect(next.album.tracks[1].trackNumber).toBe(2);
      expect(next.album.tracks[2].trackNumber).toBe(3);
    });
  });

  // --- Track-level person and recipient operations ---
  describe('Track-level operations', () => {
    it('ADD_TRACK_PERSON adds person to track', () => {
      const next = feedReducer(state, {
        type: 'ADD_TRACK_PERSON',
        payload: { trackIndex: 0 },
      });
      expect(next.album.tracks[0].persons).toHaveLength(1);
    });

    it('UPDATE_TRACK_PERSON updates person on track', () => {
      const s = makeState();
      s.album.tracks[0].persons = [createEmptyPerson()];
      const updated = { ...createEmptyPerson(), name: 'Track Person' };
      const next = feedReducer(s, {
        type: 'UPDATE_TRACK_PERSON',
        payload: { trackIndex: 0, personIndex: 0, person: updated },
      });
      expect(next.album.tracks[0].persons[0].name).toBe('Track Person');
    });

    it('REMOVE_TRACK_PERSON removes person from track', () => {
      const s = makeState();
      s.album.tracks[0].persons = [createEmptyPerson(), { ...createEmptyPerson(), name: 'Keep' }];
      const next = feedReducer(s, {
        type: 'REMOVE_TRACK_PERSON',
        payload: { trackIndex: 0, personIndex: 0 },
      });
      expect(next.album.tracks[0].persons).toHaveLength(1);
      expect(next.album.tracks[0].persons[0].name).toBe('Keep');
    });

    it('ADD_TRACK_RECIPIENT adds recipient to track', () => {
      const s = makeState();
      s.album.tracks[0].value = { type: 'lightning', method: 'keysend', recipients: [] };
      const next = feedReducer(s, {
        type: 'ADD_TRACK_RECIPIENT',
        payload: { trackIndex: 0 },
      });
      expect(next.album.tracks[0].value?.recipients).toHaveLength(1);
    });

    it('ADD_TRACK_RECIPIENT with address auto-adds support recipients', () => {
      const s = makeState();
      s.album.tracks[0].value = { type: 'lightning', method: 'keysend', recipients: [] };
      const recipient = { ...createEmptyRecipient(), name: 'Artist', address: 'artist@test.com', split: 90 };
      const next = feedReducer(s, {
        type: 'ADD_TRACK_RECIPIENT',
        payload: { trackIndex: 0, recipient },
      });
      expect(next.album.tracks[0].value?.recipients.length).toBe(3);
    });

    it('UPDATE_TRACK_RECIPIENT updates recipient on track', () => {
      const s = makeState();
      s.album.tracks[0].value = {
        type: 'lightning',
        method: 'keysend',
        recipients: [createEmptyRecipient()],
      };
      const updated = { ...createEmptyRecipient(), name: 'Updated', address: 'x@y.com', split: 50 };
      const next = feedReducer(s, {
        type: 'UPDATE_TRACK_RECIPIENT',
        payload: { trackIndex: 0, recipientIndex: 0, recipient: updated },
      });
      expect(next.album.tracks[0].value?.recipients[0].name).toBe('Updated');
    });

    it('REMOVE_TRACK_RECIPIENT removes recipient from track', () => {
      const s = makeState();
      s.album.tracks[0].value = {
        type: 'lightning',
        method: 'keysend',
        recipients: [
          { ...createEmptyRecipient(), name: 'A' },
          { ...createEmptyRecipient(), name: 'B' },
        ],
      };
      const next = feedReducer(s, {
        type: 'REMOVE_TRACK_RECIPIENT',
        payload: { trackIndex: 0, recipientIndex: 0 },
      });
      expect(next.album.tracks[0].value?.recipients).toHaveLength(1);
      expect(next.album.tracks[0].value?.recipients[0].name).toBe('B');
    });
  });

  // --- Funding ---
  describe('Funding', () => {
    it('ADD_FUNDING adds a default funding entry', () => {
      const next = feedReducer(state, { type: 'ADD_FUNDING' });
      expect(next.album.funding).toHaveLength(1);
    });

    it('ADD_FUNDING adds a custom funding entry', () => {
      const funding = { url: 'https://donate.example.com', text: 'Donate' };
      const next = feedReducer(state, { type: 'ADD_FUNDING', payload: funding });
      expect(next.album.funding[0].url).toBe('https://donate.example.com');
    });

    it('UPDATE_FUNDING updates funding at index', () => {
      const s = makeState();
      s.album.funding = [createEmptyFunding()];
      const next = feedReducer(s, {
        type: 'UPDATE_FUNDING',
        payload: { index: 0, funding: { url: 'https://new.com', text: 'New' } },
      });
      expect(next.album.funding[0].url).toBe('https://new.com');
    });

    it('REMOVE_FUNDING removes funding at index', () => {
      const s = makeState();
      s.album.funding = [
        { url: 'a', text: 'A' },
        { url: 'b', text: 'B' },
      ];
      const next = feedReducer(s, { type: 'REMOVE_FUNDING', payload: 0 });
      expect(next.album.funding).toHaveLength(1);
      expect(next.album.funding[0].text).toBe('B');
    });
  });

  // --- Feed type switching ---
  describe('Feed type switching', () => {
    it('SET_FEED_TYPE changes feedType', () => {
      const next = feedReducer(state, { type: 'SET_FEED_TYPE', payload: 'video' });
      expect(next.feedType).toBe('video');
    });

    it('SET_VIDEO_FEED sets video feed and changes feedType', () => {
      const video = createEmptyVideoAlbum();
      video.title = 'My Video';
      const next = feedReducer(state, { type: 'SET_VIDEO_FEED', payload: video });
      expect(next.videoFeed?.title).toBe('My Video');
      expect(next.feedType).toBe('video');
      expect(next.isDirty).toBe(false);
    });

    it('UPDATE_VIDEO_FEED updates video feed', () => {
      const s = makeState({ feedType: 'video', videoFeed: createEmptyVideoAlbum() });
      const next = feedReducer(s, { type: 'UPDATE_VIDEO_FEED', payload: { title: 'Updated Video' } });
      expect(next.videoFeed?.title).toBe('Updated Video');
      expect(next.isDirty).toBe(true);
    });

    it('UPDATE_VIDEO_FEED does nothing when videoFeed is null', () => {
      const next = feedReducer(state, { type: 'UPDATE_VIDEO_FEED', payload: { title: 'X' } });
      expect(next.videoFeed).toBeNull();
    });

    it('CREATE_NEW_VIDEO_FEED creates a new video feed', () => {
      const next = feedReducer(state, { type: 'CREATE_NEW_VIDEO_FEED' });
      expect(next.videoFeed).not.toBeNull();
      expect(next.videoFeed?.medium).toBe('video');
      expect(next.feedType).toBe('video');
    });
  });

  // --- Publisher feed actions ---
  describe('Publisher feed actions', () => {
    it('SET_PUBLISHER_FEED sets publisher feed and changes feedType', () => {
      const pub = createEmptyPublisherFeed();
      pub.title = 'My Label';
      const next = feedReducer(state, { type: 'SET_PUBLISHER_FEED', payload: pub });
      expect(next.publisherFeed?.title).toBe('My Label');
      expect(next.feedType).toBe('publisher');
      expect(next.isDirty).toBe(false);
    });

    it('UPDATE_PUBLISHER_FEED updates publisher feed', () => {
      const s = makeState({ feedType: 'publisher', publisherFeed: createEmptyPublisherFeed() });
      const next = feedReducer(s, { type: 'UPDATE_PUBLISHER_FEED', payload: { title: 'Updated' } });
      expect(next.publisherFeed?.title).toBe('Updated');
      expect(next.isDirty).toBe(true);
    });

    it('UPDATE_PUBLISHER_FEED does nothing when publisherFeed is null', () => {
      const next = feedReducer(state, { type: 'UPDATE_PUBLISHER_FEED', payload: { title: 'X' } });
      expect(next.publisherFeed).toBeNull();
    });

    it('ADD_REMOTE_ITEM adds a remote item', () => {
      const s = makeState({ publisherFeed: createEmptyPublisherFeed() });
      const next = feedReducer(s, { type: 'ADD_REMOTE_ITEM' });
      expect(next.publisherFeed?.remoteItems).toHaveLength(1);
    });

    it('ADD_REMOTE_ITEM adds a custom remote item', () => {
      const s = makeState({ publisherFeed: createEmptyPublisherFeed() });
      const item = { ...createEmptyRemoteItem(), feedGuid: 'abc-123', title: 'Album' };
      const next = feedReducer(s, { type: 'ADD_REMOTE_ITEM', payload: item });
      expect(next.publisherFeed?.remoteItems[0].feedGuid).toBe('abc-123');
    });

    it('UPDATE_REMOTE_ITEM updates item at index', () => {
      const s = makeState({ publisherFeed: createEmptyPublisherFeed() });
      s.publisherFeed!.remoteItems = [createEmptyRemoteItem()];
      const updated = { ...createEmptyRemoteItem(), feedGuid: 'xyz', title: 'Updated' };
      const next = feedReducer(s, { type: 'UPDATE_REMOTE_ITEM', payload: { index: 0, item: updated } });
      expect(next.publisherFeed?.remoteItems[0].feedGuid).toBe('xyz');
    });

    it('REMOVE_REMOTE_ITEM removes item at index', () => {
      const s = makeState({ publisherFeed: createEmptyPublisherFeed() });
      s.publisherFeed!.remoteItems = [
        { ...createEmptyRemoteItem(), title: 'A' },
        { ...createEmptyRemoteItem(), title: 'B' },
      ];
      const next = feedReducer(s, { type: 'REMOVE_REMOTE_ITEM', payload: 0 });
      expect(next.publisherFeed?.remoteItems).toHaveLength(1);
      expect(next.publisherFeed?.remoteItems[0].title).toBe('B');
    });

    it('REORDER_REMOTE_ITEMS reorders items', () => {
      const s = makeState({ publisherFeed: createEmptyPublisherFeed() });
      s.publisherFeed!.remoteItems = [
        { ...createEmptyRemoteItem(), title: 'A' },
        { ...createEmptyRemoteItem(), title: 'B' },
        { ...createEmptyRemoteItem(), title: 'C' },
      ];
      const next = feedReducer(s, { type: 'REORDER_REMOTE_ITEMS', payload: { fromIndex: 2, toIndex: 0 } });
      expect(next.publisherFeed?.remoteItems[0].title).toBe('C');
      expect(next.publisherFeed?.remoteItems[1].title).toBe('A');
      expect(next.publisherFeed?.remoteItems[2].title).toBe('B');
    });

    it('CREATE_NEW_PUBLISHER_FEED creates empty publisher feed', () => {
      const next = feedReducer(state, { type: 'CREATE_NEW_PUBLISHER_FEED' });
      expect(next.publisherFeed).not.toBeNull();
      expect(next.publisherFeed?.medium).toBe('publisher');
      expect(next.feedType).toBe('publisher');
    });

    it('ADD_PUBLISHER_RECIPIENT adds recipient with auto-support', () => {
      const s = makeState({ publisherFeed: createEmptyPublisherFeed() });
      s.publisherFeed!.value.recipients = [];
      const recipient = { ...createEmptyRecipient(), name: 'Label', address: 'label@test.com', split: 90 };
      const next = feedReducer(s, { type: 'ADD_PUBLISHER_RECIPIENT', payload: recipient });
      expect(next.publisherFeed?.value.recipients.length).toBe(3);
    });

    it('UPDATE_PUBLISHER_RECIPIENT updates recipient', () => {
      const s = makeState({ publisherFeed: createEmptyPublisherFeed() });
      s.publisherFeed!.value.recipients = [createEmptyRecipient()];
      const updated = { ...createEmptyRecipient(), name: 'Updated', address: 'u@t.com', split: 50 };
      const next = feedReducer(s, {
        type: 'UPDATE_PUBLISHER_RECIPIENT',
        payload: { index: 0, recipient: updated },
      });
      expect(next.publisherFeed?.value.recipients[0].name).toBe('Updated');
    });

    it('REMOVE_PUBLISHER_RECIPIENT removes recipient', () => {
      const s = makeState({ publisherFeed: createEmptyPublisherFeed() });
      s.publisherFeed!.value.recipients = [
        { ...createEmptyRecipient(), name: 'A' },
        { ...createEmptyRecipient(), name: 'B' },
      ];
      const next = feedReducer(s, { type: 'REMOVE_PUBLISHER_RECIPIENT', payload: 0 });
      expect(next.publisherFeed?.value.recipients).toHaveLength(1);
      expect(next.publisherFeed?.value.recipients[0].name).toBe('B');
    });
  });

  // --- RESET ---
  describe('RESET', () => {
    it('RESET returns to initial state', () => {
      const s = makeState();
      s.album.title = 'Modified';
      s.isDirty = true;
      const next = feedReducer(s, { type: 'RESET' });
      expect(next.isDirty).toBe(false);
      expect(next.feedType).toBe('album');
    });
  });

  // --- Unknown action ---
  describe('Unknown action', () => {
    it('returns state unchanged for unknown action type', () => {
      const next = feedReducer(state, { type: 'UNKNOWN_ACTION' } as unknown as FeedAction);
      expect(next).toBe(state);
    });
  });
});

// ---------------------------------------------------------------------------
// Track order / pub-date suites, ported from the web repo. `stateWithAlbum` is
// its makeState, renamed so it doesn't shadow this file's own.
// ---------------------------------------------------------------------------
const ALBUM_PUB_DATE = 'Sat, 01 Feb 2025 00:00:00 GMT';

const stateWithAlbum = (album: Album): FeedState => ({
  feedType: 'album',
  album,
  videoFeed: null,
  publisherFeed: null,
  isDirty: false,
  publisherFeedInstance: 0,
  feedCheck: emptyFeedCheck()
});

const albumWith = (pubDates: string[]): Album => {
  const album = createEmptyAlbum();
  album.pubDate = ALBUM_PUB_DATE;
  album.tracks = pubDates.map((pubDate, i) => ({
    ...createEmptyTrack(i + 1),
    title: `Track ${i + 1}`,
    pubDate
  }));
  return album;
};

const trackDates = (state: FeedState): string[] => state.album.tracks.map(t => t.pubDate);
const trackTimes = (state: FeedState): number[] => state.album.tracks.map(t => Date.parse(t.pubDate));
const descends = (times: number[]) => times.every((t, i) => i === 0 || t < times[i - 1]);

// A video feed in the album slot (Load from Nostr does this): the order rules go by medium.
const videoWith = (pubDates: string[]): Album => ({ ...albumWith(pubDates), medium: 'video' });

describe('feedReducer track dates on a music album', () => {
  // Chad, 2026-12-20: apps order an album by <podcast:season> and <podcast:episode>, so a
  // music track's pubDate is its real release date.
  afterEach(() => { vi.useRealTimers(); });

  it('gives an added track the current time', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T17:41:06Z'));
    const state = feedReducer(
      stateWithAlbum(albumWith(['Thu, 21 May 2026 09:01:06 GMT', 'Wed, 11 Feb 2026 05:56:00 GMT'])),
      { type: 'ADD_TRACK', payload: createEmptyTrack(3) }
    );
    expect(trackDates(state)).toEqual([
      'Thu, 21 May 2026 09:01:06 GMT', 'Wed, 11 Feb 2026 05:56:00 GMT', 'Sun, 20 Dec 2026 17:41:06 GMT'
    ]);
    expect(trackOrderIssue(state.album.tracks, state.album.medium)).toBeNull();
  });

  it('keeps every date on a reorder', () => {
    const album = albumWith([
      'Sat, 01 Feb 2025 00:00:00 GMT',
      'Sat, 01 Mar 2025 00:00:00 GMT',
      'Sat, 01 Apr 2025 00:00:00 GMT'
    ]);
    const state = feedReducer(stateWithAlbum(album), { type: 'REORDER_TRACKS', payload: { fromIndex: 2, toIndex: 0 } });
    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 3', 'Track 1', 'Track 2']);
    expect(trackDates(state)).toEqual([
      'Sat, 01 Apr 2025 00:00:00 GMT', 'Sat, 01 Feb 2025 00:00:00 GMT', 'Sat, 01 Mar 2025 00:00:00 GMT'
    ]);
    expect(state.album.tracks.map(t => t.episode)).toEqual([1, 2, 3]);
  });

  it('sorts tracks whose numbers do not match the list, and leaves the dates alone', () => {
    const album = albumWith([ALBUM_PUB_DATE, ALBUM_PUB_DATE, ALBUM_PUB_DATE]);
    album.tracks.forEach((track, i) => { track.episode = [1, 3, 2][i]; });
    expect(trackOrderIssue(album.tracks, album.medium)).toBe('numbers');

    const state = feedReducer(stateWithAlbum(album), { type: 'FIX_TRACK_ORDER' });
    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 1', 'Track 3', 'Track 2']);
    expect(state.album.tracks.map(t => t.episode)).toEqual([1, 2, 3]);
    expect(trackDates(state)).toEqual([ALBUM_PUB_DATE, ALBUM_PUB_DATE, ALBUM_PUB_DATE]);
    expect(state.isDirty).toBe(true);
  });

  it('flips a reversed import and keeps each track with its own date', () => {
    const album = albumWith([
      'Mon, 20 Jan 2025 00:00:00 GMT',
      'Mon, 13 Jan 2025 00:00:00 GMT',
      'Mon, 06 Jan 2025 00:00:00 GMT'
    ]);
    album.tracks.forEach((track, i) => { track.episode = album.tracks.length - i; });

    const state = feedReducer(stateWithAlbum(album), { type: 'FIX_TRACK_ORDER' });
    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 3', 'Track 2', 'Track 1']);
    expect(state.album.tracks.map(t => t.episode)).toEqual([1, 2, 3]);
    expect(trackDates(state)).toEqual([
      'Mon, 06 Jan 2025 00:00:00 GMT', 'Mon, 13 Jan 2025 00:00:00 GMT', 'Mon, 20 Jan 2025 00:00:00 GMT'
    ]);
  });
});

describe('feedReducer singles of a music album (tracks 2, 4 and 6 on different days)', () => {
  // Chad, 2026-12-20: "you might release track two, track four, track six ... those dates
  // would all be different if you release them over time". The artist sets each number.
  afterEach(() => { vi.useRealTimers(); });

  const release = (state: FeedState, day: string, number: number): FeedState => {
    vi.setSystemTime(new Date(day));
    const added = feedReducer(state, { type: 'ADD_TRACK', payload: { ...createEmptyTrack(1), title: `Track ${number}` } });
    return feedReducer(added, {
      type: 'SET_TRACK_NUMBER',
      payload: { index: added.album.tracks.length - 1, episode: number }
    });
  };

  it('gives each single its own date and keeps the order by track number', () => {
    vi.useFakeTimers();
    let state = stateWithAlbum(albumWith([]));
    state = release(state, '2026-10-01T12:00:00Z', 4);
    state = release(state, '2026-11-01T12:00:00Z', 2);
    state = release(state, '2026-12-01T12:00:00Z', 6);

    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 2', 'Track 4', 'Track 6']);
    expect(state.album.tracks.map(t => t.episode)).toEqual([2, 4, 6]);
    expect(trackDates(state)).toEqual([
      'Sun, 01 Nov 2026 12:00:00 GMT', 'Thu, 01 Oct 2026 12:00:00 GMT', 'Tue, 01 Dec 2026 12:00:00 GMT'
    ]);
    expect(trackOrderIssue(state.album.tracks, state.album.medium)).toBeNull();
  });

  it('proposes the next free number for a new track', () => {
    vi.useFakeTimers();
    let state = stateWithAlbum(albumWith([]));
    state = release(state, '2026-10-01T12:00:00Z', 2);
    state = release(state, '2026-11-01T12:00:00Z', 6);
    state = feedReducer(state, { type: 'ADD_TRACK', payload: createEmptyTrack(3) });
    expect(state.album.tracks[2].trackNumber).toBe(7);
    expect(state.album.tracks[2].episode).toBeUndefined();
    expect(trackOrderIssue(state.album.tracks, state.album.medium)).toBeNull();
  });

  it('keeps 2, 4 and 6 through a reorder and the fix button', () => {
    const album = albumWith([ALBUM_PUB_DATE, ALBUM_PUB_DATE, ALBUM_PUB_DATE]);
    album.tracks.forEach((track, i) => { track.episode = [2, 4, 6][i]; track.trackNumber = [2, 4, 6][i]; });
    const reordered = feedReducer(stateWithAlbum(album), { type: 'REORDER_TRACKS', payload: { fromIndex: 2, toIndex: 0 } });
    expect(reordered.album.tracks.map(t => t.title)).toEqual(['Track 3', 'Track 1', 'Track 2']);
    expect(reordered.album.tracks.map(t => t.episode)).toEqual([2, 4, 6]);

    const fixed = feedReducer(stateWithAlbum(album), { type: 'FIX_TRACK_ORDER' });
    expect(fixed.album.tracks.map(t => t.episode)).toEqual([2, 4, 6]);
  });

  it('sorts a track whose number is typed below the others, and parts a tie only on the fix', () => {
    const album = albumWith([ALBUM_PUB_DATE, ALBUM_PUB_DATE, ALBUM_PUB_DATE]);
    album.tracks.forEach((track, i) => { track.episode = [2, 4, 7][i]; });
    const moved = feedReducer(stateWithAlbum(album), { type: 'SET_TRACK_NUMBER', payload: { index: 2, episode: 3 } });
    expect(moved.album.tracks.map(t => t.episode)).toEqual([2, 3, 4]);
    expect(moved.album.tracks.map(t => t.title)).toEqual(['Track 1', 'Track 3', 'Track 2']);

    const tie = feedReducer(stateWithAlbum(album), { type: 'SET_TRACK_NUMBER', payload: { index: 2, episode: 4 } });
    expect(tie.album.tracks.map(t => t.episode)).toEqual([2, 4, 4]);
    expect(trackOrderIssue(tie.album.tracks, tie.album.medium)).toBe('numbers');
    const fixed = feedReducer(tie, { type: 'FIX_TRACK_ORDER' });
    expect(fixed.album.tracks.map(t => t.episode)).toEqual([2, 4, 5]);
  });

  it('leaves the list alone while the field is empty', () => {
    const album = albumWith([ALBUM_PUB_DATE, ALBUM_PUB_DATE]);
    const state = feedReducer(stateWithAlbum(album), { type: 'SET_TRACK_NUMBER', payload: { index: 0, episode: undefined } });
    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 1', 'Track 2']);
    expect(state.album.tracks[0].episode).toBeUndefined();
  });
});

describe('feedReducer REMOVE_TRACK on a music feed', () => {
  // The number written as <podcast:episode>, and the one on the row's badge.
  const numbers = (state: FeedState) => state.album.tracks.map(t => [t.episode ?? t.trackNumber, t.trackNumber]);

  it('keeps the numbers of an album of singles, also of a new track the user has not numbered', () => {
    const album = albumWith(['', '', '']);
    album.tracks = album.tracks.map((t, i) => ({ ...t, trackNumber: (i + 1) * 2, episode: (i + 1) * 2 }));
    const added = feedReducer(stateWithAlbum(album), { type: 'ADD_TRACK' });
    expect(numbers(added)).toEqual([[2, 2], [4, 4], [6, 6], [7, 7]]);

    const removed = feedReducer(added, { type: 'REMOVE_TRACK', payload: 0 });
    expect(numbers(removed)).toEqual([[4, 4], [6, 6], [7, 7]]);
    expect(trackOrderIssue(removed.album.tracks, 'music')).toBeNull();
  });

  it('closes the gap when no track has a number of its own', () => {
    const album = albumWith(['', '', '']);
    album.tracks = album.tracks.map((t, i) => ({ ...t, trackNumber: i + 1, episode: undefined }));
    expect(numbers(feedReducer(stateWithAlbum(album), { type: 'REMOVE_TRACK', payload: 1 }))).toEqual([[1, 1], [2, 2]]);
  });
});

describe('feedReducer SET_TRACK_NUMBER on a video feed', () => {
  it('moves the video to that position and lines the dates up, as before', () => {
    const state = feedReducer(
      stateWithAlbum(videoWith([
        'Sat, 01 Feb 2025 00:02:00 GMT',
        'Sat, 01 Feb 2025 00:01:00 GMT',
        'Sat, 01 Feb 2025 00:00:00 GMT'
      ])),
      { type: 'SET_TRACK_NUMBER', payload: { index: 2, episode: 1 } }
    );
    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 3', 'Track 1', 'Track 2']);
    expect(state.album.tracks.map(t => t.episode)).toEqual([1, 2, 3]);
    expect(descends(trackTimes(state))).toBe(true);
  });
});

describe('feedReducer ADD_TRACK on a video feed', () => {
  it('overrides the payload pubDate so added tracks descend', () => {
    // Editor.tsx dispatches a fully-built createEmptyTrack payload, whose pubDate is "now" —
    // the exact thing that made albums come out backwards. The reducer must win.
    let state = stateWithAlbum(videoWith([]));
    for (let i = 0; i < 4; i++) {
      state = feedReducer(state, { type: 'ADD_TRACK', payload: createEmptyTrack(i + 1) });
    }
    expect(state.album.tracks).toHaveLength(4);
    expect(descends(trackTimes(state))).toBe(true);
  });

  it('starts the first track at the album pubDate', () => {
    const state = feedReducer(stateWithAlbum(videoWith([])), {
      type: 'ADD_TRACK',
      payload: createEmptyTrack(1)
    });
    expect(state.album.tracks[0].pubDate).toBe(ALBUM_PUB_DATE);
  });

  it('appends below the existing tracks even when they carry real dates', () => {
    const state = feedReducer(stateWithAlbum(videoWith(['Mon, 20 Jan 2025 00:00:00 GMT'])), {
      type: 'ADD_TRACK',
      payload: createEmptyTrack(2)
    });
    expect(descends(trackTimes(state))).toBe(true);
  });
});

describe('feedReducer REORDER_TRACKS on a video feed', () => {
  it('moves the dates with the tracks', () => {
    const state = feedReducer(
      stateWithAlbum(videoWith([
        'Sat, 01 Feb 2025 00:02:00 GMT',
        'Sat, 01 Feb 2025 00:01:00 GMT',
        'Sat, 01 Feb 2025 00:00:00 GMT'
      ])),
      { type: 'REORDER_TRACKS', payload: { fromIndex: 2, toIndex: 0 } }
    );
    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 3', 'Track 1', 'Track 2']);
    expect(descends(trackTimes(state))).toBe(true);
  });

  it('still renumbers trackNumber and episode', () => {
    const state = feedReducer(
      stateWithAlbum(videoWith([
        'Sat, 01 Feb 2025 00:02:00 GMT',
        'Sat, 01 Feb 2025 00:01:00 GMT',
        'Sat, 01 Feb 2025 00:00:00 GMT'
      ])),
      { type: 'REORDER_TRACKS', payload: { fromIndex: 2, toIndex: 0 } }
    );
    expect(state.album.tracks.map(t => t.trackNumber)).toEqual([1, 2, 3]);
    expect(state.album.tracks.map(t => t.episode)).toEqual([1, 2, 3]);
  });
});

describe('feedReducer FIX_TRACK_ORDER on a video feed', () => {
  it('repairs an album whose tracks carry ascending creation timestamps', () => {
    // Exactly what issue #94 reported: built in MSP before this fix.
    const state = feedReducer(
      stateWithAlbum(videoWith([
        'Sat, 01 Feb 2025 00:00:00 GMT',
        'Sat, 01 Feb 2025 00:01:00 GMT',
        'Sat, 01 Feb 2025 00:02:00 GMT'
      ])),
      { type: 'FIX_TRACK_ORDER' }
    );
    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 1', 'Track 2', 'Track 3']);
    expect(trackDates(state)).toEqual([
      'Sat, 01 Feb 2025 00:02:00 GMT',
      'Sat, 01 Feb 2025 00:01:00 GMT',
      'Sat, 01 Feb 2025 00:00:00 GMT'
    ]);
  });

  it('flips an imported newest-first feed and then fixes its dates', () => {
    const album = videoWith([
      'Mon, 20 Jan 2025 00:00:00 GMT',
      'Mon, 13 Jan 2025 00:00:00 GMT',
      'Mon, 06 Jan 2025 00:00:00 GMT'
    ]);
    album.tracks.forEach((track, i) => { track.episode = album.tracks.length - i; });

    const state = feedReducer(stateWithAlbum(album), { type: 'FIX_TRACK_ORDER' });

    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 3', 'Track 2', 'Track 1']);
    expect(state.album.tracks.map(t => t.episode)).toEqual([1, 2, 3]);
    expect(descends(trackTimes(state))).toBe(true);
  });

  it('spreads an import whose tracks all share one date', () => {
    const state = feedReducer(
      stateWithAlbum(videoWith([ALBUM_PUB_DATE, ALBUM_PUB_DATE, ALBUM_PUB_DATE])),
      { type: 'FIX_TRACK_ORDER' }
    );
    expect(descends(trackTimes(state))).toBe(true);
  });

  it('leaves an already-correct album alone', () => {
    const album = videoWith([
      'Sat, 01 Feb 2025 00:02:00 GMT',
      'Sat, 01 Feb 2025 00:01:00 GMT',
      'Sat, 01 Feb 2025 00:00:00 GMT'
    ]);
    const state = feedReducer(stateWithAlbum(album), { type: 'FIX_TRACK_ORDER' });
    expect(state.album.tracks.map(t => t.title)).toEqual(['Track 1', 'Track 2', 'Track 3']);
    expect(trackDates(state)).toEqual(album.tracks.map(t => t.pubDate));
  });

  it('marks the feed dirty so the fix gets saved', () => {
    const state = feedReducer(
      stateWithAlbum(videoWith([ALBUM_PUB_DATE, ALBUM_PUB_DATE])),
      { type: 'FIX_TRACK_ORDER' }
    );
    expect(state.isDirty).toBe(true);
  });
});

describe('feedReducer video feeds', () => {
  it('applies the same date ordering to the video feed', () => {
    const video = albumWith([]);
    video.medium = 'video';
    const state = feedReducer(
      { ...stateWithAlbum(createEmptyAlbum()), feedType: 'video', videoFeed: video },
      { type: 'ADD_TRACK', payload: createEmptyTrack(1, 'video/mp4') }
    );
    expect(state.videoFeed!.tracks[0].pubDate).toBe(ALBUM_PUB_DATE);
  });
});

describe('feedReducer feed check', () => {
  const imported = (): Album => ({
    ...albumWith([ALBUM_PUB_DATE, ALBUM_PUB_DATE]),
    imageUrl: 'https://example.com/art.jpg',
    tracks: albumWith([ALBUM_PUB_DATE, ALBUM_PUB_DATE]).tracks.map((t, i) => ({ ...t, enclosureUrl: `https://example.com/${i}.mp3` }))
  });
  const finding: FeedIssue = { code: 'transcripts-multiple', level: 'should', area: 'tracks', message: 'two transcripts', itemIndex: 1 };

  const openAfterImport = () => {
    const state = feedReducer(stateWithAlbum(createEmptyAlbum()), { type: 'SET_ALBUM', payload: imported() });
    return feedReducer(state, { type: 'OPEN_FEED_CHECK', payload: { sourceFindings: [finding] } });
  };

  it('opens, binds findings to tracks by document order, and starts a link run', () => {
    const state = openAfterImport();
    expect(state.feedCheck.open).toBe(true);
    expect(state.feedCheck.feedType).toBe('album');
    expect(state.feedCheck.sourceFindings[0].trackId).toBe(state.album.tracks[1].id);
    expect(state.feedCheck.linkRun?.id).toBe(1);
    expect(state.feedCheck.linkRun?.targets.map(t => t.url)).toEqual([
      'https://example.com/art.jpg', 'https://example.com/0.mp3', 'https://example.com/1.mp3'
    ]);
  });

  it('checks at most LINK_CHECK_LIMIT links in one run', () => {
    const big = { ...imported(), tracks: Array.from({ length: 150 }, (_, i) => ({ ...createEmptyTrack(i + 1), enclosureUrl: `https://example.com/${i}.mp3` })) };
    const state = feedReducer(feedReducer(stateWithAlbum(createEmptyAlbum()), { type: 'SET_ALBUM', payload: big }), { type: 'OPEN_FEED_CHECK' });
    expect(state.feedCheck.linkRun?.targets).toHaveLength(LINK_CHECK_LIMIT);
    expect(state.feedCheck.linkRun?.targets[0].url).toBe('https://example.com/art.jpg');
  });

  it('keeps findings and results when closed and reopened', () => {
    let state = openAfterImport();
    state = feedReducer(state, { type: 'LINK_CHECK_RESULT', payload: { runId: 1, url: 'https://example.com/0.mp3', result: { status: 'broken' } } });
    state = feedReducer(state, { type: 'CLOSE_FEED_CHECK' });
    expect(state.feedCheck.open).toBe(false);
    state = feedReducer(state, { type: 'OPEN_FEED_CHECK' });
    expect(state.feedCheck.linkRun?.id).toBe(1);
    expect(state.feedCheck.links['https://example.com/0.mp3']).toEqual({ status: 'broken' });
    expect(state.feedCheck.sourceFindings).toHaveLength(1);
  });

  it('ignores a result from an earlier run', () => {
    let state = openAfterImport();
    state = feedReducer(state, { type: 'RUN_LINK_CHECK' });
    expect(state.feedCheck.linkRun?.id).toBe(2);
    const stale = feedReducer(state, { type: 'LINK_CHECK_RESULT', payload: { runId: 1, url: 'https://example.com/0.mp3', result: { status: 'broken' } } });
    expect(stale).toBe(state);
  });

  it('Check again clears the previous results', () => {
    let state = openAfterImport();
    state = feedReducer(state, { type: 'LINK_CHECK_RESULT', payload: { runId: 1, url: 'https://example.com/0.mp3', result: { status: 'ok' } } });
    state = feedReducer(state, { type: 'RUN_LINK_CHECK' });
    expect(state.feedCheck.links).toEqual({});
  });

  it('resets on every whole-feed swap but never reuses a run id', () => {
    const swaps = [
      { type: 'SET_ALBUM' as const, payload: imported() },
      { type: 'SET_VIDEO_FEED' as const, payload: imported() },
      { type: 'SET_PUBLISHER_FEED' as const, payload: createEmptyPublisherFeed() },
      { type: 'CREATE_NEW_VIDEO_FEED' as const },
      { type: 'CREATE_NEW_PUBLISHER_FEED' as const },
      { type: 'RESET' as const }
    ];
    for (const swap of swaps) {
      const state = feedReducer(openAfterImport(), swap);
      expect(state.feedCheck).toEqual({ ...emptyFeedCheck(), runSeq: 1 });
    }
    const reopened = feedReducer(feedReducer(openAfterImport(), { type: 'RESET' }), { type: 'OPEN_FEED_CHECK' });
    expect(reopened.feedCheck.linkRun?.id).toBe(2);
  });

  it('keeps the panel when a publish re-dispatches the same publisher feed', () => {
    const publisher = createEmptyPublisherFeed();
    const publisherFinding: FeedIssue = { code: 'publisher-items-dropped', level: 'should', area: 'file', message: 'items' };
    let state = feedReducer(stateWithAlbum(createEmptyAlbum()), { type: 'SET_PUBLISHER_FEED', payload: publisher });
    state = feedReducer(state, { type: 'OPEN_FEED_CHECK', payload: { sourceFindings: [publisherFinding] } });
    const before = state.feedCheck;

    // PublishSection: same GUID, rewritten catalog URLs.
    state = feedReducer(state, { type: 'SET_PUBLISHER_FEED', payload: { ...publisher, lastBuildDate: 'later' } });
    expect(state.feedCheck).toBe(before);

    // A different publisher feed still resets.
    state = feedReducer(state, { type: 'SET_PUBLISHER_FEED', payload: createEmptyPublisherFeed() });
    expect(state.feedCheck.open).toBe(false);
    expect(state.feedCheck.sourceFindings).toEqual([]);
  });

  it('drops the findings and checks again after a switch to another feed type', () => {
    let state = openAfterImport();
    state = feedReducer(state, { type: 'SET_FEED_TYPE', payload: 'publisher' });
    state = feedReducer({ ...state, publisherFeed: createEmptyPublisherFeed() }, { type: 'OPEN_FEED_CHECK' });
    expect(state.feedCheck.feedType).toBe('publisher');
    expect(state.feedCheck.sourceFindings).toEqual([]);
    expect(state.feedCheck.linkRun?.id).toBe(2);
  });
});

describe('feedReducer SET_TRACK_ENCLOSURE_URL and SET_TRACK_MEASURED', () => {
  const OLD = 'https://artist.example/1.mp3';
  const NEW = 'https://artist.example/2.flac';
  const withFile = (): FeedState => {
    const album = albumWith(['Sat, 01 Feb 2025 00:02:00 GMT', 'Sat, 01 Feb 2025 00:01:00 GMT']);
    album.tracks[1] = { ...album.tracks[1], enclosureUrl: OLD, enclosureLength: '4000000', enclosureType: 'audio/mpeg' };
    return stateWithAlbum(album);
  };
  const type = (state: FeedState, trackId: string, url: string, duration?: string) => feedReducer(state, {
    type: 'SET_TRACK_ENCLOSURE_URL', payload: { trackId, url, enclosureType: 'audio/flac', duration }
  });
  const measured = (state: FeedState, trackId: string, url: string, bytes = 41_667_743, guess = false) => feedReducer(state, {
    type: 'SET_TRACK_MEASURED', payload: { trackId, url, size: { bytes, guess } }
  });

  it('a new URL drops the old size, sets the type, and takes the new size', () => {
    let state = withFile();
    const { id } = state.album.tracks[1];
    state = type(state, id, NEW);
    expect(state.album.tracks[1]).toMatchObject({ enclosureUrl: NEW, enclosureType: 'audio/flac', enclosureLength: '' });
    state = measured(state, id, NEW);
    expect(state.album.tracks[1]).toMatchObject({ enclosureLength: '41667743', enclosureLengthGuess: false });
    expect(state.isDirty).toBe(true);
  });

  it('a pasted Nostr video brings its own duration', () => {
    const state = withFile();
    expect(type(state, state.album.tracks[1].id, NEW, '00:04:00').album.tracks[1].duration).toBe('00:04:00');
  });

  it('follows the track through a reorder, and into the feed type the user left', () => {
    let state = withFile();
    const { id } = state.album.tracks[1];
    state = type(state, id, NEW);
    state = feedReducer(state, { type: 'REORDER_TRACKS', payload: { fromIndex: 1, toIndex: 0 } });
    state = feedReducer(state, { type: 'CREATE_NEW_VIDEO_FEED' });
    state = measured(state, id, NEW);
    expect(state.feedType).toBe('video');
    expect(state.album.tracks[0].enclosureLength).toBe('41667743');
    expect(state.album.tracks[1].enclosureLength).toBe('');
  });

  it('reaches a track of the video feed', () => {
    let state = feedReducer(withFile(), { type: 'CREATE_NEW_VIDEO_FEED' });
    state = { ...state, videoFeed: { ...state.videoFeed!, tracks: [{ ...createEmptyTrack(1), enclosureUrl: NEW }] } };
    state = measured(state, state.videoFeed!.tracks[0].id, NEW);
    expect(state.videoFeed!.tracks[0].enclosureLength).toBe('41667743');
  });

  it('changes nothing for a track that went, another URL, or a size already known', () => {
    const state = withFile();
    const { id } = state.album.tracks[1];
    expect(measured(state, 'no-such-track', OLD)).toBe(state);
    expect(type(state, 'no-such-track', NEW)).toBe(state);
    expect(measured(state, id, NEW)).toBe(state);
    expect(measured(state, id, OLD, 1_600_000, true)).toBe(state);
    const known = measured(state, id, OLD);
    expect(measured(known, id, OLD)).toBe(known);
  });
});

describe('feedReducer SET_ALTERNATE_ENCLOSURE_MEASURED', () => {
  // A size or height lookup lands up to ~10 s after it starts. It names the
  // track and the version by id, so it lands right whatever the user did meanwhile.
  const FLAC = 'https://example.com/1.flac';
  const withVersion = (version: Partial<AlternateEnclosure> = {}): FeedState => {
    const album = albumWith(['Sat, 01 Feb 2025 00:02:00 GMT', 'Sat, 01 Feb 2025 00:01:00 GMT']);
    album.tracks[1].alternateEnclosures = [{ id: 'v', type: 'audio/flac', sources: [{ uri: FLAC }], ...version }];
    return stateWithAlbum(album);
  };
  const measured = (state: FeedState, trackId: string, url = FLAC) => feedReducer(state, {
    type: 'SET_ALTERNATE_ENCLOSURE_MEASURED', payload: { trackId, versionId: 'v', url, field: 'length', value: '31200000' }
  });

  it('writes the size to that version, wherever its track is now', () => {
    let state = withVersion();
    const trackId = state.album.tracks[1].id;
    state = feedReducer(state, { type: 'REORDER_TRACKS', payload: { fromIndex: 1, toIndex: 0 } });
    state = measured(state, trackId);
    expect(state.album.tracks[0].alternateEnclosures![0].length).toBe('31200000');
    expect(state.album.tracks[1].alternateEnclosures).toBeUndefined();
    expect(state.isDirty).toBe(true);
  });

  it('matches the URL without its surrounding spaces', () => {
    const state = withVersion({ sources: [{ uri: ` ${FLAC} ` }] });
    expect(measured(state, state.album.tracks[1].id).album.tracks[1].alternateEnclosures![0].length).toBe('31200000');
  });

  it('changes nothing if, meanwhile, the URL changed, a size was typed, or the version or track went', () => {
    for (const state of [withVersion({ sources: [{ uri: 'https://example.com/2.flac' }] }), withVersion({ length: '42' }), withVersion({ id: 'w' })]) {
      expect(measured(state, state.album.tracks[1].id)).toBe(state);
    }
    const state = withVersion();
    expect(measured(state, 'no-such-track')).toBe(state);
  });

  it('writes a measured video height the same way, unless one was typed', () => {
    const MP4 = 'https://example.com/1.mp4';
    const height = (state: FeedState) => feedReducer(state, {
      type: 'SET_ALTERNATE_ENCLOSURE_MEASURED', payload: { trackId: state.album.tracks[1].id, versionId: 'v', url: MP4, field: 'height', value: '1080' }
    });
    const video = withVersion({ type: 'video/mp4', length: '58390859', sources: [{ uri: MP4 }] });
    expect(height(video).album.tracks[1].alternateEnclosures![0]).toMatchObject({ height: '1080', length: '58390859' });
    const typed = withVersion({ type: 'video/mp4', height: '720', sources: [{ uri: MP4 }] });
    expect(height(typed)).toBe(typed);
  });
});

describe('feedReducer SET_PUBLISHER_GUID', () => {
  // A Podcast Index lookup lands after a network round trip. It names the
  // publisher by URL, so it can't write over an edit made meanwhile.
  const URL_A = 'https://example.com/artist.xml';
  // Built inline, not with makeState: the Desktop App's copy of this file has
  // its own makeState, and this block reaches it through the sync.
  const withPublisher = (fields: Partial<Album>): FeedState => ({
    feedType: 'album',
    album: { ...createEmptyAlbum(), ...fields },
    videoFeed: null,
    publisherFeed: null,
    isDirty: false,
    publisherFeedInstance: 0,
    feedCheck: emptyFeedCheck()
  });
  const found = (state: FeedState, feedUrl = URL_A) =>
    feedReducer(state, { type: 'SET_PUBLISHER_GUID', payload: { feedUrl, feedGuid: 'artist-guid' } });

  it('sets the GUID and keeps the rel an imported feed states', () => {
    const state = found(withPublisher({ publisher: { feedGuid: '', feedUrl: URL_A, rel: 'artist' } }));
    expect(state.album.publisher).toEqual({ feedGuid: 'artist-guid', feedUrl: URL_A, rel: 'artist' });
    expect(state.isDirty).toBe(true);
  });

  it('keeps the other publishers', () => {
    const label = { feedGuid: 'label-guid', feedUrl: 'https://example.com/label.xml', rel: 'label' };
    const state = found(withPublisher({ publisher: { feedGuid: '', feedUrl: URL_A }, additionalPublishers: [label] }));
    expect(state.album.additionalPublishers).toEqual([label]);
  });

  it('changes nothing when the URL was edited meanwhile', () => {
    const state = withPublisher({ publisher: { feedGuid: '', feedUrl: 'https://example.com/artist.xm' } });
    expect(found(state)).toBe(state);
  });
});

// The local file sits on the feed, so a save can only go back to the file of that feed.
// One id beside the store, as before 2026-12, survived New, an import and a switch of
// type: the next save then took the file of another feed.
describe('feedReducer local file', () => {
  const localFile = { id: 'my_album', guid: 'a' };
  const withFile = (): FeedState => ({
    ...stateWithAlbum({ ...albumWith([]), localFile, sourceFileName: 'my_album.xml' }),
    publisherFeed: { ...createEmptyPublisherFeed(), podcastGuid: 'p', localFile: { id: 'label', guid: 'p' }, sourceFileName: 'label.xml' }
  });

  const file = { localFile: { id: 'x', guid: null }, sourceFileName: 'feed.xml' };

  it('SET_LOCAL_FILE goes to the feed that was saved and is not an edit', () => {
    const before = stateWithAlbum(albumWith([]));
    const { podcastGuid } = before.album;
    const album = feedReducer(before, { type: 'SET_LOCAL_FILE', payload: { feedType: 'album', podcastGuid, ...file } });
    expect(album.album).toEqual({ ...before.album, ...file });
    expect(album.isDirty).toBe(false);

    // Saved, then switched back to Album before the save was done.
    const publisher = feedReducer(withFile(), { type: 'SET_LOCAL_FILE', payload: { feedType: 'publisher', podcastGuid: 'p', ...file } });
    expect(publisher.publisherFeed).toMatchObject(file);
    expect(publisher.album.localFile).toEqual(localFile);
  });

  it('SET_LOCAL_FILE skips a feed that was opened while the save still ran', () => {
    const state = withFile();
    expect(feedReducer(state, { type: 'SET_LOCAL_FILE', payload: { feedType: 'album', podcastGuid: 'the one before', ...file } })).toBe(state);
  });

  it('each feed type has its own file', () => {
    const state = withFile();
    expect(activeLocalFile(state)).toEqual(localFile);
    expect(activeLocalFile({ ...state, feedType: 'publisher' })).toEqual({ id: 'label', guid: 'p' });
    expect(activeLocalFile(feedReducer(state, { type: 'CREATE_NEW_VIDEO_FEED' }))).toBeUndefined();
  });

  it('a new feed and a loaded one have no file of the feed before', () => {
    expect(activeLocalFile(feedReducer(withFile(), { type: 'SET_ALBUM', payload: createEmptyAlbum() }))).toBeUndefined();
    expect(activeLocalFile(feedReducer(withFile(), { type: 'CREATE_NEW_PUBLISHER_FEED' }))).toBeUndefined();
  });

  it('an edit keeps it', () => {
    const state = feedReducer(withFile(), { type: 'UPDATE_ALBUM', payload: { title: 'New', podcastGuid: 'b' } });
    expect(activeLocalFile(state)).toEqual(localFile);
  });

  it('FORGET_LOCAL_FILE drops it from the feed that has it, on screen or not', () => {
    const state = feedReducer(withFile(), { type: 'FORGET_LOCAL_FILE', payload: 'label' });
    expect(state.publisherFeed?.localFile).toBeUndefined();
    expect(state.publisherFeed?.sourceFileName).toBe('label.xml');
    expect(state.album.localFile).toEqual(localFile);
    expect(feedReducer(state, { type: 'FORGET_LOCAL_FILE', payload: 'other' })).toBe(state);
  });

  it('a new publisher GUID that drops the imported name drops the file too', () => {
    const state: FeedState = { ...withFile(), feedType: 'publisher' };
    // What PublisherInfoSection sends from its "generate" button.
    const renewed = feedReducer(state, { type: 'UPDATE_PUBLISHER_FEED', payload: { podcastGuid: 'q', sourceFileName: undefined } });
    expect(activeLocalFile(renewed)).toBeUndefined();
    const typed = feedReducer(state, { type: 'UPDATE_PUBLISHER_FEED', payload: { podcastGuid: 'q' } });
    expect(activeLocalFile(typed)).toEqual({ id: 'label', guid: 'p' });
  });
});
