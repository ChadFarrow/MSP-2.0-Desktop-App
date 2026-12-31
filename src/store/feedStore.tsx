// MSP 2.0 - Feed State Management (React Context)
import { createContext, useContext, useReducer, useEffect } from 'react';
import type { ReactNode } from 'react';
import type { Album, Track, Person, PersonRole, ValueRecipient, Funding, PublisherFeed, RemoteItem, FeedType } from '../types/feed';
import { createEmptyAlbum, createEmptyTrack, createEmptyPerson, createEmptyPersonRole, createEmptyRecipient, createEmptyFunding, createEmptyPublisherFeed, createEmptyRemoteItem, createEmptyVideoAlbum, createSupportRecipients, isCommunitySupport, hasUserRecipients, fillPersonalSplitDefault, rebalancePersonalForSupport } from '../types/feed';
import { albumStorage, videoStorage, publisherStorage, feedTypeStorage, knownFeedsStorage } from '../utils/storage';
import { rememberOpenedFeed, rememberReplacedFeed, type KnownFeed } from '../utils/knownFeeds';
import { newTrackPubDate, nextTrackNumber, ordersByTrackNumber, renumberTracks, resequenceTrackDates, sortByTrackNumber, trackOrderIssue } from '../utils/trackOrder';
import { catalogRole, withRole } from '../utils/publisherRole';
import { bindSourceFindings, type FeedIssue, type FeedSnapshot } from '../utils/feedChecks';
import { collectLinkTargets, runLinkCheck, LINK_CHECK_LIMIT, type LinkResult, type LinkTarget } from '../utils/linkCheck';
import { probeLink } from '../utils/mediaProbe';
import { withMeasured, type MeasuredField } from '../utils/alternateEnclosure';
import { enclosureUrlChange, withEnclosureMeasured, type MeasuredEnclosure } from '../utils/enclosureSize';
import { withPartyGuid } from '../utils/publisherParties';

export type { FeedType };

// Action types
export type FeedAction =
  | { type: 'SET_ALBUM'; payload: Album }
  | { type: 'UPDATE_ALBUM'; payload: Partial<Album> }
  | { type: 'ADD_PERSON'; payload?: Person }
  | { type: 'UPDATE_PERSON'; payload: { index: number; person: Person } }
  | { type: 'REMOVE_PERSON'; payload: number }
  | { type: 'ADD_PERSON_ROLE'; payload: { personIndex: number; role?: PersonRole } }
  | { type: 'UPDATE_PERSON_ROLE'; payload: { personIndex: number; roleIndex: number; role: PersonRole } }
  | { type: 'REMOVE_PERSON_ROLE'; payload: { personIndex: number; roleIndex: number } }
  | { type: 'ADD_RECIPIENT'; payload?: ValueRecipient }
  | { type: 'UPDATE_RECIPIENT'; payload: { index: number; recipient: ValueRecipient } }
  | { type: 'REMOVE_RECIPIENT'; payload: number }
  | { type: 'ADD_FUNDING'; payload?: Funding }
  | { type: 'UPDATE_FUNDING'; payload: { index: number; funding: Funding } }
  | { type: 'REMOVE_FUNDING'; payload: number }
  | { type: 'ADD_TRACK'; payload?: Track }
  | { type: 'UPDATE_TRACK'; payload: { index: number; track: Partial<Track> } }
  // A track's media URL, by track id: a pasted Nostr address resolves late. A new
  // URL drops the old file's size (see enclosureUrlChange).
  | { type: 'SET_TRACK_ENCLOSURE_URL'; payload: { trackId: string; url: string; enclosureType: string; duration?: string } }
  // A duration or size lookup that lands late: by track id and URL, never by index (see withEnclosureMeasured).
  | { type: 'SET_TRACK_MEASURED'; payload: { trackId: string; url: string } & MeasuredEnclosure }
  // New GUIDs the user asked for: the feed's, some tracks' (by track id), or both.
  // Nothing else changes a track's GUID (see TrackGuidField).
  | { type: 'RENEW_GUIDS'; payload: { podcastGuid?: string; trackGuids?: Record<string, string> } }
  // The feed on screen owns its track GUIDs: it was just opened, or the user said
  // to keep them (see knownFeeds.ts).
  | { type: 'CLAIM_TRACK_GUIDS' }
  // A Podcast Index lookup that lands late: by URL, never by position (see withPartyGuid).
  | { type: 'SET_PUBLISHER_GUID'; payload: { feedUrl: string; feedGuid: string; onlyMissing?: boolean } }
  // A size or height lookup that lands late: by id, never by index (see withMeasured).
  | { type: 'SET_ALTERNATE_ENCLOSURE_MEASURED'; payload: { trackId: string; versionId: string; url: string; field: MeasuredField; value: string } }
  | { type: 'REMOVE_TRACK'; payload: number }
  | { type: 'REORDER_TRACKS'; payload: { fromIndex: number; toIndex: number } }
  | { type: 'FIX_TRACK_ORDER' }
  | { type: 'SET_TRACK_NUMBER'; payload: { index: number; episode: number | undefined } }
  | { type: 'ADD_TRACK_PERSON'; payload: { trackIndex: number; person?: Person } }
  | { type: 'UPDATE_TRACK_PERSON'; payload: { trackIndex: number; personIndex: number; person: Person } }
  | { type: 'REMOVE_TRACK_PERSON'; payload: { trackIndex: number; personIndex: number } }
  | { type: 'ADD_TRACK_PERSON_ROLE'; payload: { trackIndex: number; personIndex: number; role?: PersonRole } }
  | { type: 'UPDATE_TRACK_PERSON_ROLE'; payload: { trackIndex: number; personIndex: number; roleIndex: number; role: PersonRole } }
  | { type: 'REMOVE_TRACK_PERSON_ROLE'; payload: { trackIndex: number; personIndex: number; roleIndex: number } }
  | { type: 'ADD_TRACK_RECIPIENT'; payload: { trackIndex: number; recipient?: ValueRecipient } }
  | { type: 'UPDATE_TRACK_RECIPIENT'; payload: { trackIndex: number; recipientIndex: number; recipient: ValueRecipient } }
  | { type: 'REMOVE_TRACK_RECIPIENT'; payload: { trackIndex: number; recipientIndex: number } }
  | { type: 'RESET' }
  // Publisher feed actions
  | { type: 'SET_FEED_TYPE'; payload: FeedType }
  | { type: 'SET_PUBLISHER_FEED'; payload: PublisherFeed }
  | { type: 'UPDATE_PUBLISHER_FEED'; payload: Partial<PublisherFeed> }
  | { type: 'ADD_REMOTE_ITEM'; payload?: RemoteItem }
  | { type: 'UPDATE_REMOTE_ITEM'; payload: { index: number; item: RemoteItem } }
  | { type: 'REMOVE_REMOTE_ITEM'; payload: number }
  | { type: 'REORDER_REMOTE_ITEMS'; payload: { fromIndex: number; toIndex: number } }
  | { type: 'SET_PUBLISHER_ROLE'; payload: string }
  | { type: 'CREATE_NEW_PUBLISHER_FEED' }
  | { type: 'ADD_PUBLISHER_RECIPIENT'; payload?: ValueRecipient }
  | { type: 'UPDATE_PUBLISHER_RECIPIENT'; payload: { index: number; recipient: ValueRecipient } }
  | { type: 'REMOVE_PUBLISHER_RECIPIENT'; payload: number }
  // Video feed actions
  | { type: 'SET_VIDEO_FEED'; payload: Album }
  | { type: 'UPDATE_VIDEO_FEED'; payload: Partial<Album> }
  | { type: 'CREATE_NEW_VIDEO_FEED' }
  // Feed check panel
  | { type: 'OPEN_FEED_CHECK'; payload?: { sourceFindings?: FeedIssue[] } }
  | { type: 'CLOSE_FEED_CHECK' }
  | { type: 'RUN_LINK_CHECK' }
  | { type: 'LINK_CHECK_RESULT'; payload: { runId: number; url: string; result: LinkResult } };

/**
 * The Feed check panel's state. It lives here rather than in the Editor because
 * the Editor is keyed on podcastGuid and remounts on every keystroke in the GUID
 * field — local state would vanish exactly while the user fixes a "GUID isn't a
 * UUID" item. Not persisted: findings describe one import, and after a reload
 * "Check feed" still gives the live checks and a fresh link run.
 */
export interface FeedCheckState {
  open: boolean;
  /** The feed type the findings and links belong to. Switching type hides them. */
  feedType: FeedType | null;
  /** feedInspect.ts findings from the last import, bound to track ids. */
  sourceFindings: FeedIssue[];
  /** The link check in progress. Its id gates LINK_CHECK_RESULT. */
  linkRun: { id: number; targets: LinkTarget[] } | null;
  /** Results of the current run, by URL. */
  links: Record<string, LinkResult>;
  /** Monotonic; survives resets so a late result from an old run can never match a new one. */
  runSeq: number;
}

// State interface
export interface FeedState {
  feedType: FeedType;
  album: Album;
  videoFeed: Album | null;
  publisherFeed: PublisherFeed | null;
  isDirty: boolean;
  // Bumped every time a whole publisher feed is swapped in (import, new, publish
  // rewrite). Editor sections that keep feed-scoped local state watch this to
  // know they're looking at a different feed — the podcastGuid can't serve as
  // that signal because the user can type into the GUID field.
  publisherFeedInstance: number;
  feedCheck: FeedCheckState;
  /** The feeds this browser has opened, newest last, for the track GUID warning. */
  knownFeeds: KnownFeed[];
}

export const emptyFeedCheck = (runSeq = 0): FeedCheckState => ({
  open: false,
  feedType: null,
  sourceFindings: [],
  linkRun: null,
  links: {},
  runSeq
});

// Initial state - try to load from localStorage first
export const initialState: FeedState = {
  feedType: feedTypeStorage.load(),
  album: albumStorage.load() || createEmptyAlbum(),
  videoFeed: videoStorage.load() || null,
  publisherFeed: publisherStorage.load() || null,
  isDirty: false,
  publisherFeedInstance: 0,
  feedCheck: emptyFeedCheck(),
  knownFeeds: knownFeedsStorage.load()
};

// Helper to get the current active album (album or videoFeed based on feedType)
function getActiveAlbum(state: FeedState): Album {
  if (state.feedType === 'video' && state.videoFeed) {
    return state.videoFeed;
  }
  return state.album;
}

// Helper to update the correct feed based on feedType
function updateActiveFeed(state: FeedState, albumUpdate: Album): FeedState {
  if (state.feedType === 'video') {
    return { ...state, videoFeed: albumUpdate, isDirty: true };
  }
  return { ...state, album: albumUpdate, isDirty: true };
}

// Change one track by id, in whichever feed has it: a lookup can land after the
// user switched between Album and Video. Unchanged state when the track is gone
// or `change` returns null.
function updateTrackById(state: FeedState, trackId: string, change: (track: Track) => Partial<Track> | null): FeedState {
  for (const slot of ['album', 'videoFeed'] as const) {
    const feed = state[slot];
    const track = feed?.tracks.find(t => t.id === trackId);
    if (!feed || !track) continue;
    const patch = change(track);
    if (!patch) return state;
    const tracks = feed.tracks.map(t => (t.id === trackId ? { ...t, ...patch } : t));
    return { ...state, [slot]: { ...feed, tracks }, isDirty: true };
  }
  return state;
}

// What the Feed check reads: the feed the user is looking at.
function feedSnapshot(state: FeedState): FeedSnapshot {
  return { feedType: state.feedType, album: getActiveAlbum(state), publisherFeed: state.publisherFeed };
}

// A whole feed was swapped in, so the last feed's findings and links no longer apply.
function withFeedCheckReset(state: FeedState): FeedState {
  return { ...state, feedCheck: emptyFeedCheck(state.feedCheck.runSeq) };
}

// Start a link run over the feed's current links, dropping the previous run's results.
function startLinkRun(state: FeedState, check: FeedCheckState): FeedCheckState {
  const id = check.runSeq + 1;
  const targets = collectLinkTargets(feedSnapshot(state)).slice(0, LINK_CHECK_LIMIT);
  return { ...check, runSeq: id, linkRun: { id, targets }, links: {} };
}

// Keep a value block's splits summing to 100 after a recipient edit. Editing a
// community-support row rebalances the (single) personal recipient; editing a
// personal row only fills a blank Lightning-address split. Shared by the album,
// track, and publisher recipient reducers.
function applyUpdateSplitRules(
  recipients: ValueRecipient[],
  editedIndex: number,
  editedRecipient: ValueRecipient
): ValueRecipient[] {
  return isCommunitySupport(editedRecipient)
    ? rebalancePersonalForSupport(recipients)
    : fillPersonalSplitDefault(recipients, editedIndex);
}

// Rebalance the personal recipient only when the removed row was a support split.
function applyRemoveSplitRules(
  recipients: ValueRecipient[],
  removed: ValueRecipient | undefined
): ValueRecipient[] {
  return removed && isCommunitySupport(removed)
    ? rebalancePersonalForSupport(recipients)
    : recipients;
}

// Reducer (exported for tests; the app always reaches it through FeedProvider)
export function feedReducer(state: FeedState, action: FeedAction): FeedState {
  // Get the active album for actions that work on the current feed
  const activeAlbum = getActiveAlbum(state);

  switch (action.type) {
    case 'SET_ALBUM':
      feedTypeStorage.save('album');
      return withFeedCheckReset({ ...state, album: action.payload, feedType: 'album', isDirty: false });

    case 'UPDATE_ALBUM':
      return updateActiveFeed(state, { ...activeAlbum, ...action.payload });

    case 'ADD_PERSON':
      return updateActiveFeed(state, {
        ...activeAlbum,
        persons: [...activeAlbum.persons, action.payload || createEmptyPerson()]
      });

    case 'UPDATE_PERSON':
      return updateActiveFeed(state, {
        ...activeAlbum,
        persons: activeAlbum.persons.map((p, i) =>
          i === action.payload.index ? action.payload.person : p
        )
      });

    case 'REMOVE_PERSON':
      return updateActiveFeed(state, {
        ...activeAlbum,
        persons: activeAlbum.persons.filter((_, i) => i !== action.payload)
      });

    case 'ADD_PERSON_ROLE': {
      const persons = [...activeAlbum.persons];
      const person = persons[action.payload.personIndex];
      if (person) {
        persons[action.payload.personIndex] = {
          ...person,
          roles: [...person.roles, action.payload.role || createEmptyPersonRole()]
        };
      }
      return updateActiveFeed(state, { ...activeAlbum, persons });
    }

    case 'UPDATE_PERSON_ROLE': {
      const persons = [...activeAlbum.persons];
      const person = persons[action.payload.personIndex];
      if (person) {
        persons[action.payload.personIndex] = {
          ...person,
          roles: person.roles.map((r, i) =>
            i === action.payload.roleIndex ? action.payload.role : r
          )
        };
      }
      return updateActiveFeed(state, { ...activeAlbum, persons });
    }

    case 'REMOVE_PERSON_ROLE': {
      const persons = [...activeAlbum.persons];
      const person = persons[action.payload.personIndex];
      if (person && person.roles.length > 1) {
        persons[action.payload.personIndex] = {
          ...person,
          roles: person.roles.filter((_, i) => i !== action.payload.roleIndex)
        };
      }
      return updateActiveFeed(state, { ...activeAlbum, persons });
    }

    case 'ADD_RECIPIENT': {
      const newRecipient = action.payload || createEmptyRecipient();
      const currentRecipients = activeAlbum.value.recipients;
      // Filter out empty placeholder recipients when adding a real one
      const filteredRecipients = newRecipient.address
        ? currentRecipients.filter(r => r.address)
        : currentRecipients;
      // Auto-add support recipients if this is the first user recipient
      const shouldAddSupport = newRecipient.address &&
        !isCommunitySupport(newRecipient) &&
        !hasUserRecipients(currentRecipients);
      const newRecipients = shouldAddSupport
        ? [...filteredRecipients, newRecipient, ...createSupportRecipients(filteredRecipients)]
        : [...filteredRecipients, newRecipient];
      return updateActiveFeed(state, {
        ...activeAlbum,
        value: {
          ...activeAlbum.value,
          recipients: newRecipients
        }
      });
    }

    case 'UPDATE_RECIPIENT': {
      const updatedRecipient = action.payload.recipient;
      const currentRecipients = activeAlbum.value.recipients;
      const updatedRecipients = currentRecipients.map((r, i) =>
        i === action.payload.index ? updatedRecipient : r
      );
      // Auto-add community support recipients when user fills in their first address
      const hadUserRecipients = hasUserRecipients(currentRecipients);
      const nowHasUserRecipients = hasUserRecipients(updatedRecipients);
      const shouldAddSupport = !hadUserRecipients && nowHasUserRecipients;
      const withSupport = shouldAddSupport
        ? [...updatedRecipients, ...createSupportRecipients(updatedRecipients)]
        : updatedRecipients;
      const finalRecipients = applyUpdateSplitRules(withSupport, action.payload.index, updatedRecipient);
      return updateActiveFeed(state, {
        ...activeAlbum,
        value: {
          ...activeAlbum.value,
          recipients: finalRecipients
        }
      });
    }

    case 'REMOVE_RECIPIENT': {
      const currentRecipients = activeAlbum.value.recipients;
      const removed = currentRecipients[action.payload];
      const remaining = currentRecipients.filter((_, i) => i !== action.payload);
      return updateActiveFeed(state, {
        ...activeAlbum,
        value: {
          ...activeAlbum.value,
          recipients: applyRemoveSplitRules(remaining, removed)
        }
      });
    }

    case 'ADD_FUNDING':
      return updateActiveFeed(state, {
        ...activeAlbum,
        funding: [...(activeAlbum.funding || []), action.payload || createEmptyFunding()]
      });

    case 'UPDATE_FUNDING':
      return updateActiveFeed(state, {
        ...activeAlbum,
        funding: (activeAlbum.funding || []).map((f, i) =>
          i === action.payload.index ? action.payload.funding : f
        )
      });

    case 'REMOVE_FUNDING':
      return updateActiveFeed(state, {
        ...activeAlbum,
        funding: (activeAlbum.funding || []).filter((_, i) => i !== action.payload)
      });

    case 'ADD_TRACK': {
      const payload = action.payload || createEmptyTrack(activeAlbum.tracks.length + 1);
      // Music: the next free number, so an album of singles (2, 4, 6) gets 7, not 4.
      const newTrack = ordersByTrackNumber(activeAlbum.medium) && payload.episode === undefined
        ? { ...payload, trackNumber: nextTrackNumber(activeAlbum.tracks) }
        : payload;
      // Stamp the date here, overriding the payload, so every dispatch site agrees. Music: the
      // current time, the track's release; apps order by track number. Video: older than the
      // oldest video, because apps play a video feed newest-first.
      return updateActiveFeed(state, {
        ...activeAlbum,
        tracks: [
          ...activeAlbum.tracks,
          { ...newTrack, pubDate: newTrackPubDate(activeAlbum.medium, activeAlbum.tracks, activeAlbum.pubDate) }
        ]
      });
    }

    case 'UPDATE_TRACK':
      return updateActiveFeed(state, {
        ...activeAlbum,
        tracks: activeAlbum.tracks.map((t, i) =>
          i === action.payload.index ? { ...t, ...action.payload.track } : t
        )
      });

    case 'SET_TRACK_ENCLOSURE_URL': {
      const { trackId, url, enclosureType, duration } = action.payload;
      return updateTrackById(state, trackId, track => ({
        ...enclosureUrlChange(track, url, enclosureType),
        ...(duration ? { duration } : {})
      }));
    }

    case 'SET_TRACK_MEASURED': {
      const { trackId, url, ...found } = action.payload;
      return updateTrackById(state, trackId, track => withEnclosureMeasured(track, url, found));
    }

    case 'RENEW_GUIDS': {
      const { podcastGuid, trackGuids = {} } = action.payload;
      const next = updateActiveFeed(state, {
        ...activeAlbum,
        ...(podcastGuid === undefined ? {} : { podcastGuid }),
        // Feed and track GUIDs together make a new album out of this one, and its
        // download must not replace the old album's file (NewFeedGuidModal).
        ...(podcastGuid !== undefined && action.payload.trackGuids ? { sourceFileName: undefined } : {}),
        tracks: activeAlbum.tracks.map(t => (trackGuids[t.id] ? { ...t, guid: trackGuids[t.id] } : t))
      });
      // Under a new feed GUID this is another feed, and any track GUID it keeps
      // still belongs to the feed it was.
      return podcastGuid === undefined
        ? next
        : { ...next, knownFeeds: rememberReplacedFeed(state.knownFeeds, activeAlbum) };
    }

    case 'CLAIM_TRACK_GUIDS':
      // A publisher feed has no tracks.
      if (state.feedType === 'publisher') return state;
      return { ...state, knownFeeds: rememberOpenedFeed(state.knownFeeds, activeAlbum) };

    case 'SET_PUBLISHER_GUID': {
      // The lookup started when the URL was typed or the feed opened; the user may
      // have edited, moved or removed that publisher since. Unchanged state when
      // no publisher is at that URL any more, and every other field (rel, the
      // other parties) is kept.
      const { feedUrl, feedGuid, onlyMissing } = action.payload;
      const fields = withPartyGuid(activeAlbum, feedUrl, feedGuid, onlyMissing);
      if (!fields) return state;
      return updateActiveFeed(state, { ...activeAlbum, ...fields });
    }

    case 'SET_ALTERNATE_ENCLOSURE_MEASURED': {
      // The lookup started up to ~10 s ago; the track may have moved, been
      // collapsed or edited since. Unchanged state when the value no longer fits.
      const { trackId, versionId, url, field, value } = action.payload;
      const track = activeAlbum.tracks.find(t => t.id === trackId);
      const enclosures = track && withMeasured(track.alternateEnclosures ?? [], versionId, url, field, value);
      if (!enclosures) return state;
      return updateActiveFeed(state, {
        ...activeAlbum,
        tracks: activeAlbum.tracks.map(t => (t.id === trackId ? { ...t, alternateEnclosures: enclosures } : t))
      });
    }

    case 'REMOVE_TRACK': {
      const tracks = activeAlbum.tracks.filter((_, i) => i !== action.payload);
      // Music: a track keeps its own number (singles 4 and 6 stay 4 and 6 without 2), and one
      // the user has not numbered follows the track above it. Video: the number is the position.
      const byNumber = ordersByTrackNumber(activeAlbum.medium);
      let previous = 0;
      return updateActiveFeed(state, {
        ...activeAlbum,
        tracks: tracks.map((t, i) => {
          previous = byNumber ? t.episode ?? previous + 1 : i + 1;
          return { ...t, trackNumber: previous };
        })
      });
    }

    case 'REORDER_TRACKS': {
      const tracks = [...activeAlbum.tracks];
      const [removed] = tracks.splice(action.payload.fromIndex, 1);
      tracks.splice(action.payload.toIndex, 0, removed);
      // Music: the album's own numbers follow the new order, and each track keeps its release
      // date. Video: dates have to follow the new order or the reorder is invisible to apps.
      if (ordersByTrackNumber(activeAlbum.medium)) {
        return updateActiveFeed(state, { ...activeAlbum, tracks: renumberTracks(tracks) });
      }
      const renumbered = tracks.map((t, i) => ({ ...t, trackNumber: i + 1, episode: i + 1 }));
      return updateActiveFeed(state, {
        ...activeAlbum,
        tracks: resequenceTrackDates(renumbered, activeAlbum.pubDate)
      });
    }

    case 'FIX_TRACK_ORDER': {
      // Music: the track numbers are the order, so sort by them (a reversed import flips) and
      // part any tie. Video: flip a reversed import, then line the dates up with the list.
      if (ordersByTrackNumber(activeAlbum.medium)) {
        return updateActiveFeed(state, {
          ...activeAlbum,
          tracks: renumberTracks(sortByTrackNumber(activeAlbum.tracks))
        });
      }
      const tracks = trackOrderIssue(activeAlbum.tracks, activeAlbum.medium) === 'reversed'
        ? [...activeAlbum.tracks].reverse()
        : activeAlbum.tracks;
      const renumbered = tracks.map((t, i) => ({ ...t, trackNumber: i + 1, episode: i + 1 }));
      return updateActiveFeed(state, {
        ...activeAlbum,
        tracks: resequenceTrackDates(renumbered, activeAlbum.pubDate)
      });
    }

    case 'SET_TRACK_NUMBER': {
      // The Track # field, on every keystroke.
      const { index, episode } = action.payload;
      const tracks = activeAlbum.tracks.map((t, i) => (i === index ? { ...t, episode } : t));
      if (ordersByTrackNumber(activeAlbum.medium)) {
        // Music: the artist names the track's number (Chad, 2026-12-20: "you might release
        // track two, track four, track six"); the list moves the track to its place and no
        // other number or date changes.
        if (episode === undefined) return updateActiveFeed(state, { ...activeAlbum, tracks });
        const numbered = tracks.map((t, i) => (i === index ? { ...t, trackNumber: episode } : t));
        return updateActiveFeed(state, { ...activeAlbum, tracks: sortByTrackNumber(numbered) });
      }
      // Video: the number is the position; move the video there and line the dates up.
      const toIndex = episode === undefined ? -1 : episode - 1;
      if (toIndex < 0 || toIndex >= tracks.length || toIndex === index) {
        return updateActiveFeed(state, { ...activeAlbum, tracks });
      }
      const moved = [...tracks];
      const [removed] = moved.splice(index, 1);
      moved.splice(toIndex, 0, removed);
      const renumbered = moved.map((t, i) => ({ ...t, trackNumber: i + 1, episode: i + 1 }));
      return updateActiveFeed(state, {
        ...activeAlbum,
        tracks: resequenceTrackDates(renumbered, activeAlbum.pubDate)
      });
    }

    case 'ADD_TRACK_PERSON': {
      const tracks = [...activeAlbum.tracks];
      const track = tracks[action.payload.trackIndex];
      if (track) {
        tracks[action.payload.trackIndex] = {
          ...track,
          persons: [...track.persons, action.payload.person || createEmptyPerson()]
        };
      }
      return updateActiveFeed(state, { ...activeAlbum, tracks });
    }

    case 'UPDATE_TRACK_PERSON': {
      const tracks = [...activeAlbum.tracks];
      const track = tracks[action.payload.trackIndex];
      if (track) {
        tracks[action.payload.trackIndex] = {
          ...track,
          persons: track.persons.map((p, i) =>
            i === action.payload.personIndex ? action.payload.person : p
          )
        };
      }
      return updateActiveFeed(state, { ...activeAlbum, tracks });
    }

    case 'REMOVE_TRACK_PERSON': {
      const tracks = [...activeAlbum.tracks];
      const track = tracks[action.payload.trackIndex];
      if (track) {
        tracks[action.payload.trackIndex] = {
          ...track,
          persons: track.persons.filter((_, i) => i !== action.payload.personIndex)
        };
      }
      return updateActiveFeed(state, { ...activeAlbum, tracks });
    }

    case 'ADD_TRACK_PERSON_ROLE': {
      const tracks = [...activeAlbum.tracks];
      const track = tracks[action.payload.trackIndex];
      if (track) {
        const persons = [...track.persons];
        const person = persons[action.payload.personIndex];
        if (person) {
          persons[action.payload.personIndex] = {
            ...person,
            roles: [...person.roles, action.payload.role || createEmptyPersonRole()]
          };
          tracks[action.payload.trackIndex] = { ...track, persons };
        }
      }
      return updateActiveFeed(state, { ...activeAlbum, tracks });
    }

    case 'UPDATE_TRACK_PERSON_ROLE': {
      const tracks = [...activeAlbum.tracks];
      const track = tracks[action.payload.trackIndex];
      if (track) {
        const persons = [...track.persons];
        const person = persons[action.payload.personIndex];
        if (person) {
          persons[action.payload.personIndex] = {
            ...person,
            roles: person.roles.map((r, i) =>
              i === action.payload.roleIndex ? action.payload.role : r
            )
          };
          tracks[action.payload.trackIndex] = { ...track, persons };
        }
      }
      return updateActiveFeed(state, { ...activeAlbum, tracks });
    }

    case 'REMOVE_TRACK_PERSON_ROLE': {
      const tracks = [...activeAlbum.tracks];
      const track = tracks[action.payload.trackIndex];
      if (track) {
        const persons = [...track.persons];
        const person = persons[action.payload.personIndex];
        if (person && person.roles.length > 1) {
          persons[action.payload.personIndex] = {
            ...person,
            roles: person.roles.filter((_, i) => i !== action.payload.roleIndex)
          };
          tracks[action.payload.trackIndex] = { ...track, persons };
        }
      }
      return updateActiveFeed(state, { ...activeAlbum, tracks });
    }

    case 'ADD_TRACK_RECIPIENT': {
      const tracks = [...activeAlbum.tracks];
      const track = tracks[action.payload.trackIndex];
      if (track) {
        const value = track.value || { type: 'lightning' as const, method: 'keysend' as const, recipients: [] };
        const newRecipient = action.payload.recipient || createEmptyRecipient();
        const currentRecipients = value.recipients;
        // Filter out empty placeholder recipients when adding a real one
        const filteredRecipients = newRecipient.address
          ? currentRecipients.filter(r => r.address)
          : currentRecipients;
        // Auto-add support recipients if this is the first user recipient
        const shouldAddSupport = newRecipient.address &&
          !isCommunitySupport(newRecipient) &&
          !hasUserRecipients(currentRecipients);
        const newRecipients = shouldAddSupport
          ? [...filteredRecipients, newRecipient, ...createSupportRecipients(filteredRecipients)]
          : [...filteredRecipients, newRecipient];
        tracks[action.payload.trackIndex] = {
          ...track,
          value: {
            ...value,
            recipients: newRecipients
          }
        };
      }
      return updateActiveFeed(state, { ...activeAlbum, tracks });
    }

    case 'UPDATE_TRACK_RECIPIENT': {
      const tracks = [...activeAlbum.tracks];
      const track = tracks[action.payload.trackIndex];
      if (track && track.value) {
        const updatedRecipient = action.payload.recipient;
        const currentRecipients = track.value.recipients;
        const updatedRecipients = currentRecipients.map((r, i) =>
          i === action.payload.recipientIndex ? updatedRecipient : r
        );
        // Auto-add community support recipients when user fills in their first address
        const hadUserRecipients = hasUserRecipients(currentRecipients);
        const nowHasUserRecipients = hasUserRecipients(updatedRecipients);
        const shouldAddSupport = !hadUserRecipients && nowHasUserRecipients;
        const withSupport = shouldAddSupport
          ? [...updatedRecipients, ...createSupportRecipients(updatedRecipients)]
          : updatedRecipients;
        const finalRecipients = applyUpdateSplitRules(withSupport, action.payload.recipientIndex, updatedRecipient);
        tracks[action.payload.trackIndex] = {
          ...track,
          value: {
            ...track.value,
            recipients: finalRecipients
          }
        };
      }
      return updateActiveFeed(state, { ...activeAlbum, tracks });
    }

    case 'REMOVE_TRACK_RECIPIENT': {
      const tracks = [...activeAlbum.tracks];
      const track = tracks[action.payload.trackIndex];
      if (track && track.value) {
        const removed = track.value.recipients[action.payload.recipientIndex];
        const remaining = track.value.recipients.filter((_, i) => i !== action.payload.recipientIndex);
        tracks[action.payload.trackIndex] = {
          ...track,
          value: {
            ...track.value,
            recipients: applyRemoveSplitRules(remaining, removed)
          }
        };
      }
      return updateActiveFeed(state, { ...activeAlbum, tracks });
    }

    case 'RESET':
      return { ...initialState, knownFeeds: state.knownFeeds, feedCheck: emptyFeedCheck(state.feedCheck.runSeq) };

    // Publisher feed actions
    case 'SET_FEED_TYPE':
      feedTypeStorage.save(action.payload);
      return { ...state, feedType: action.payload };

    case 'SET_PUBLISHER_FEED': {
      feedTypeStorage.save('publisher');
      const next: FeedState = {
        ...state,
        publisherFeed: action.payload,
        feedType: 'publisher',
        isDirty: false,
        publisherFeedInstance: state.publisherFeedInstance + 1
      };
      // PublishSection re-dispatches the SAME feed after a publish rewrites its
      // catalog URLs. That is not a new feed, so the Feed check keeps its findings
      // and links. An import of a feed with the same GUID still gets fresh ones:
      // handleImport follows SET_* with OPEN_FEED_CHECK, which replaces them.
      const sameFeed = state.feedType === 'publisher'
        && !!state.publisherFeed
        && state.publisherFeed.podcastGuid === action.payload.podcastGuid;
      return sameFeed ? next : withFeedCheckReset(next);
    }

    case 'UPDATE_PUBLISHER_FEED':
      if (!state.publisherFeed) return state;
      return {
        ...state,
        publisherFeed: { ...state.publisherFeed, ...action.payload },
        isDirty: true
      };

    case 'ADD_REMOTE_ITEM': {
      if (!state.publisherFeed) return state;
      // A new catalog item takes the role the rest of the catalog states, so
      // the publisher chooses it once rather than per feed.
      const newItem = action.payload || createEmptyRemoteItem();
      const role = catalogRole(state.publisherFeed.remoteItems);
      return {
        ...state,
        publisherFeed: {
          ...state.publisherFeed,
          remoteItems: [
            ...state.publisherFeed.remoteItems,
            role && newItem.rel === undefined ? withRole(newItem, role) : newItem
          ]
        },
        isDirty: true
      };
    }

    case 'SET_PUBLISHER_ROLE':
      if (!state.publisherFeed) return state;
      return {
        ...state,
        publisherFeed: {
          ...state.publisherFeed,
          remoteItems: state.publisherFeed.remoteItems.map(item => withRole(item, action.payload))
        },
        isDirty: true
      };

    case 'UPDATE_REMOTE_ITEM':
      if (!state.publisherFeed) return state;
      return {
        ...state,
        publisherFeed: {
          ...state.publisherFeed,
          remoteItems: state.publisherFeed.remoteItems.map((item, i) =>
            i === action.payload.index ? action.payload.item : item
          )
        },
        isDirty: true
      };

    case 'REMOVE_REMOTE_ITEM':
      if (!state.publisherFeed) return state;
      return {
        ...state,
        publisherFeed: {
          ...state.publisherFeed,
          remoteItems: state.publisherFeed.remoteItems.filter((_, i) => i !== action.payload)
        },
        isDirty: true
      };

    case 'REORDER_REMOTE_ITEMS': {
      if (!state.publisherFeed) return state;
      const { fromIndex, toIndex } = action.payload;
      const items = [...state.publisherFeed.remoteItems];
      const [removed] = items.splice(fromIndex, 1);
      items.splice(toIndex, 0, removed);
      return {
        ...state,
        publisherFeed: {
          ...state.publisherFeed,
          remoteItems: items
        },
        isDirty: true
      };
    }

    case 'CREATE_NEW_PUBLISHER_FEED':
      feedTypeStorage.save('publisher');
      return withFeedCheckReset({
        ...state,
        publisherFeed: createEmptyPublisherFeed(),
        feedType: 'publisher',
        isDirty: true,
        publisherFeedInstance: state.publisherFeedInstance + 1
      });

    case 'ADD_PUBLISHER_RECIPIENT': {
      if (!state.publisherFeed) return state;
      const newRecipient = action.payload || createEmptyRecipient();
      const currentRecipients = state.publisherFeed.value.recipients;
      // Filter out empty placeholder recipients when adding a real one
      const filteredRecipients = newRecipient.address
        ? currentRecipients.filter(r => r.address)
        : currentRecipients;
      // Auto-add support recipients if this is the first user recipient
      const shouldAddSupport = newRecipient.address &&
        !isCommunitySupport(newRecipient) &&
        !hasUserRecipients(currentRecipients);
      const newRecipients = shouldAddSupport
        ? [...filteredRecipients, newRecipient, ...createSupportRecipients(filteredRecipients)]
        : [...filteredRecipients, newRecipient];
      return {
        ...state,
        publisherFeed: {
          ...state.publisherFeed,
          value: {
            ...state.publisherFeed.value,
            recipients: newRecipients
          }
        },
        isDirty: true
      };
    }

    case 'UPDATE_PUBLISHER_RECIPIENT': {
      if (!state.publisherFeed) return state;
      const updatedRecipient = action.payload.recipient;
      const currentRecipients = state.publisherFeed.value.recipients;
      const updatedRecipients = currentRecipients.map((r, i) =>
        i === action.payload.index ? updatedRecipient : r
      );
      // Auto-add community support recipients when user fills in their first address
      const hadUserRecipients = hasUserRecipients(currentRecipients);
      const nowHasUserRecipients = hasUserRecipients(updatedRecipients);
      const shouldAddSupport = !hadUserRecipients && nowHasUserRecipients;
      const withSupport = shouldAddSupport
        ? [...updatedRecipients, ...createSupportRecipients(updatedRecipients)]
        : updatedRecipients;
      const finalRecipients = applyUpdateSplitRules(withSupport, action.payload.index, updatedRecipient);
      return {
        ...state,
        publisherFeed: {
          ...state.publisherFeed,
          value: {
            ...state.publisherFeed.value,
            recipients: finalRecipients
          }
        },
        isDirty: true
      };
    }

    case 'REMOVE_PUBLISHER_RECIPIENT': {
      if (!state.publisherFeed) return state;
      const currentRecipients = state.publisherFeed.value.recipients;
      const removed = currentRecipients[action.payload];
      const remaining = currentRecipients.filter((_, i) => i !== action.payload);
      return {
        ...state,
        publisherFeed: {
          ...state.publisherFeed,
          value: {
            ...state.publisherFeed.value,
            recipients: applyRemoveSplitRules(remaining, removed)
          }
        },
        isDirty: true
      };
    }

    // Video feed actions
    case 'SET_VIDEO_FEED':
      feedTypeStorage.save('video');
      return withFeedCheckReset({ ...state, videoFeed: action.payload, feedType: 'video', isDirty: false });

    case 'UPDATE_VIDEO_FEED':
      if (!state.videoFeed) return state;
      return {
        ...state,
        videoFeed: { ...state.videoFeed, ...action.payload },
        isDirty: true
      };

    case 'CREATE_NEW_VIDEO_FEED':
      feedTypeStorage.save('video');
      return withFeedCheckReset({
        ...state,
        videoFeed: createEmptyVideoAlbum(),
        feedType: 'video',
        isDirty: true
      });

    // Feed check panel
    case 'OPEN_FEED_CHECK': {
      const check = state.feedCheck;
      const sameFeed = check.feedType === state.feedType;
      const findings = action.payload?.sourceFindings;
      // Fresh findings come straight after an import, while the tracks are still in
      // document order, so item N binds to track N.
      const sourceFindings = findings
        ? bindSourceFindings(findings, activeAlbum.tracks)
        : sameFeed ? check.sourceFindings : [];
      const opened: FeedCheckState = { ...check, open: true, feedType: state.feedType, sourceFindings };
      // Reopening the same feed keeps its results; a new import or feed type checks again.
      const needsRun = !!findings || !sameFeed || !check.linkRun;
      return { ...state, feedCheck: needsRun ? startLinkRun(state, opened) : opened };
    }

    case 'CLOSE_FEED_CHECK':
      return { ...state, feedCheck: { ...state.feedCheck, open: false } };

    case 'RUN_LINK_CHECK':
      return { ...state, feedCheck: startLinkRun(state, state.feedCheck) };

    case 'LINK_CHECK_RESULT': {
      const check = state.feedCheck;
      if (action.payload.runId !== check.linkRun?.id) return state;
      return { ...state, feedCheck: { ...check, links: { ...check.links, [action.payload.url]: action.payload.result } } };
    }

    default:
      return state;
  }
}

// Context
interface FeedContextType {
  state: FeedState;
  dispatch: React.Dispatch<FeedAction>;
}

const FeedContext = createContext<FeedContextType | undefined>(undefined);

// Provider
export function FeedProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(feedReducer, initialState);

  // Auto-save to localStorage, debounced so rapid edits (every keystroke produces
  // a new state object) collapse into one write ~0.5s after the user pauses.
  useEffect(() => {
    const timer = setTimeout(() => albumStorage.save(state.album), 500);
    return () => clearTimeout(timer);
  }, [state.album]);

  // Auto-save video feed to localStorage (debounced)
  useEffect(() => {
    if (!state.videoFeed) return;
    const timer = setTimeout(() => videoStorage.save(state.videoFeed!), 500);
    return () => clearTimeout(timer);
  }, [state.videoFeed]);

  // Auto-save publisher feed to localStorage (debounced)
  useEffect(() => {
    if (!state.publisherFeed) return;
    const timer = setTimeout(() => publisherStorage.save(state.publisherFeed!), 500);
    return () => clearTimeout(timer);
  }, [state.publisherFeed]);

  useEffect(() => {
    knownFeedsStorage.save(state.knownFeeds);
  }, [state.knownFeeds]);

  // Feed check link run. Lives in the provider, which never remounts. A new run,
  // or a feed swap (which clears linkRun), aborts the old one, so its results can
  // never land on the next feed; LINK_CHECK_RESULT also checks the run id.
  const linkRun = state.feedCheck.linkRun;
  useEffect(() => {
    if (!linkRun) return;
    const controller = new AbortController();
    void runLinkCheck(linkRun.targets, {
      probe: probeLink,
      signal: controller.signal,
      onResult: (url, result) => dispatch({ type: 'LINK_CHECK_RESULT', payload: { runId: linkRun.id, url, result } })
    });
    return () => controller.abort();
  }, [linkRun]);

  return (
    <FeedContext.Provider value={{ state, dispatch }}>
      {children}
    </FeedContext.Provider>
  );
}

// Hook
export function useFeed() {
  const context = useContext(FeedContext);
  if (context === undefined) {
    throw new Error('useFeed must be used within a FeedProvider');
  }
  return context;
}
