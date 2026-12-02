// Which feed owns which track GUID, as far as this browser knows.
//
// A feed built from an older one can keep the older feed's track GUIDs, and
// apps then take two songs for one episode. MSP can only compare with feeds it
// has seen: each feed the user opened, and a feed as it was right before its
// feed GUID was replaced. (Podcast Index looks an episode GUID up inside one
// named feed only, so nothing can search all feeds for one.)
//
// The rule that keeps the normal path quiet: opening a feed makes it the owner
// of every track GUID in it, so opening, editing and saving your own feed never
// warns, even when another feed has the same GUIDs.
//
// Pure and node-safe; the list itself is FeedState.knownFeeds, kept in localStorage.
import type { Album, Track } from '../types/feed';

export interface KnownTrack {
  guid: string;
  title: string;
}

export interface KnownFeed {
  podcastGuid: string;
  title: string;
  /** The track GUIDs this feed owns. */
  tracks: KnownTrack[];
}

/** The known track that a track shares its GUID with. */
export interface GuidMatch {
  feedTitle: string;
  trackTitle: string;
}

// The list shares localStorage's ~5 MB with the drafts, so it must stay small.
export const KNOWN_FEEDS_LIMIT = 50;
export const KNOWN_TRACKS_LIMIT = 2000;
const TITLE_LIMIT = 80;
// A real GUID is a UUID or a URL. A longer one is left out, so no feed can fill the storage.
export const GUID_LIMIT = 500;

type FeedIdentity = Pick<Album, 'podcastGuid' | 'title' | 'tracks'>;

// Feed GUIDs are UUIDs, so case means nothing. A track GUID is any string, so it does.
const feedKey = (podcastGuid: string | undefined): string => (podcastGuid ?? '').trim().toLowerCase();
const trackKey = (guid: string | undefined): string => (guid ?? '').trim();
const isStorable = (guid: string): boolean => guid.length > 0 && guid.length <= GUID_LIMIT;
const shortTitle = (title: string | undefined): string => (title ?? '').trim().slice(0, TITLE_LIMIT);

function ownedTracks(tracks: Track[]): KnownTrack[] {
  return tracks
    .filter(track => isStorable(trackKey(track.guid)))
    .map(track => ({ guid: trackKey(track.guid), title: shortTitle(track.title) }));
}

// Newest last. Drops the oldest feeds until the list fits.
function withFeed(known: KnownFeed[], feed: KnownFeed): KnownFeed[] {
  const key = feedKey(feed.podcastGuid);
  const list = [
    ...known.filter(other => feedKey(other.podcastGuid) !== key),
    { ...feed, tracks: feed.tracks.slice(-KNOWN_TRACKS_LIMIT) }
  ];
  let total = list.reduce((sum, entry) => sum + entry.tracks.length, 0);
  while (list.length > KNOWN_FEEDS_LIMIT || total > KNOWN_TRACKS_LIMIT) {
    total -= list.shift()!.tracks.length;
  }
  return list;
}

/**
 * A feed was opened, or the user said to keep its GUIDs: it owns every track GUID in it. A feed with no feed GUID is
 * not kept, because nothing could tell it apart from the feed on screen.
 */
export function rememberOpenedFeed(known: KnownFeed[], feed: FeedIdentity): KnownFeed[] {
  const tracks = ownedTracks(feed.tracks);
  if (!isStorable(feedKey(feed.podcastGuid)) || tracks.length === 0) return known;
  return withFeed(known, { podcastGuid: feed.podcastGuid.trim(), title: shortTitle(feed.title), tracks });
}

/**
 * A feed's GUID is about to be replaced: keep what the feed was. Only the tracks
 * it owns count (one that already matches another feed still belongs to that
 * feed), and only those with a file, since a track without one was never published.
 */
export function rememberReplacedFeed(known: KnownFeed[], feed: FeedIdentity): KnownFeed[] {
  const key = feedKey(feed.podcastGuid);
  if (!isStorable(key)) return known;
  const matches = trackGuidMatches(feed, known);
  const tracks = ownedTracks(feed.tracks.filter(track => !matches.has(track.id) && track.enclosureUrl?.trim()));
  // The names it was opened with win: the user may have typed the new album's
  // names over them before replacing the GUID, and the warning names the old one.
  const before = known.find(other => feedKey(other.podcastGuid) === key);
  const merged = new Map([...tracks, ...(before?.tracks ?? [])].map(track => [track.guid, track]));
  if (merged.size === 0) return known;
  return withFeed(known, {
    podcastGuid: feed.podcastGuid.trim(),
    title: before?.title || shortTitle(feed.title),
    tracks: [...merged.values()]
  });
}

/** The tracks, by id, whose GUID belongs to another known feed and not to this one. */
export function trackGuidMatches(feed: FeedIdentity, known: KnownFeed[]): Map<string, GuidMatch> {
  const matches = new Map<string, GuidMatch>();
  const key = feedKey(feed.podcastGuid);
  if (!key || known.length === 0) return matches;
  const own = new Set<string>();
  const elsewhere = new Map<string, GuidMatch>();
  for (const other of known) {
    const isThisFeed = feedKey(other.podcastGuid) === key;
    for (const track of other.tracks) {
      if (isThisFeed) own.add(track.guid);
      else elsewhere.set(track.guid, { feedTitle: other.title, trackTitle: track.title });
    }
  }
  for (const track of feed.tracks) {
    const guid = trackKey(track.guid);
    const match = guid && !own.has(guid) ? elsewhere.get(guid) : undefined;
    if (match) matches.set(track.id, match);
  }
  return matches;
}

/** `"Tal Vez Cínico" in the feed "Tal Vez Cínico - Single"`, for a warning's sentence. */
export function describeGuidMatch(match: GuidMatch, isVideo: boolean): string {
  const track = match.trackTitle ? `"${match.trackTitle}"` : isVideo ? 'a video' : 'a track';
  return `${track} in ${match.feedTitle ? `the feed "${match.feedTitle}"` : 'another feed'}`;
}

/** What localStorage holds, or an empty list when it is not a list of known feeds. */
export function parseKnownFeeds(stored: unknown): KnownFeed[] {
  if (!Array.isArray(stored)) return [];
  const isText = (value: unknown): value is string => typeof value === 'string';
  return stored.filter((feed): feed is KnownFeed =>
    !!feed && isText(feed.podcastGuid) && isText(feed.title) && Array.isArray(feed.tracks) &&
    feed.tracks.every((track: unknown) => {
      const { guid, title } = (track ?? {}) as Partial<KnownTrack>;
      return isText(guid) && isText(title);
    })
  );
}
