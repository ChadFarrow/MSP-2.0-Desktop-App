// Centralized localStorage utilities for MSP 2.0
import type { Album, Person, PersonGroup, PersonRole, PublisherFeed, FeedType, Track, ValueRecipient } from '../types/feed';
import { isOldMspSupport, migratePersonGroup, MSP_SUPPORT_RECIPIENT } from '../types/feed';
import { migrateStoredAlternateEnclosures, migrateStoredLocations } from './xmlParser';
import { parseKnownFeeds, type KnownFeed } from './knownFeeds';
import type { NostrUser } from '../types/nostr';

// Storage keys
export const STORAGE_KEYS = {
  ALBUM_DATA: 'msp2-album-data',
  VIDEO_DATA: 'msp2-video-data',
  PUBLISHER_DATA: 'msp2-publisher-data',
  KNOWN_FEEDS: 'msp2-known-feeds',
  FEED_TYPE: 'msp2-feed-type',
  NOSTR_USER: 'msp2-nostr-user',
  HOSTED_PREFIX: 'msp2-hosted-',
  PENDING_HOSTED: 'msp2-pending-hosted',
  EMAIL_SESSION: 'msp2-email-session',
  WELCOME_SEEN: 'msp2-welcome-seen'
} as const;

// Migration helper: convert old person format to new format
// Old: { name, href, img, group, role }
// New: { name, href, img, roles: [{group, role}] }
interface OldPerson {
  name: string;
  href?: string;
  img?: string;
  npub?: string;
  group?: string;
  role?: string;
  roles?: PersonRole[];
}

// Stored JSON has no type: a value that is not a string reads as absent. This
// runs at store load, outside getItem's try, so a throw here stops the app.
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
// An object that is not a list: what a stored person, role, track or draft must be.
const isRecord = (value: unknown): value is object => typeof value === 'object' && value !== null && !Array.isArray(value);

// The generator calls string methods on a person's name, href, img and npub
// (escapeXml), so a stored number, list, object or null there made View Feed and
// Save throw ("str.charCodeAt is not a function"). No code path of MSP writes
// such a value: it comes from a hand edit or another script on this origin, and
// the load is the place to clean it. A name that is a number keeps its digits;
// any other name that is not text reads as ''. A link that is not text is dropped.
const storedName = (value: unknown): string =>
  typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
const storedLink = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

// A draft saved before 2026-12 holds MSP's old hyphen groups
// ('creative-direction'); migratePersonGroup() gives their taxonomy names.
function migratePerson(person: OldPerson): Person {
  // Already migrated
  if (Array.isArray(person.roles)) {
    const roles = person.roles
      .filter(isRecord)
      .map(role => ({ group: migratePersonGroup(text(role.group)), role: text(role.role) }));
    const migrated: Person = {
      ...(person as Person),
      name: storedName(person.name),
      // A person keeps a tag: with no role left it is written bare (cast / host).
      roles: roles.length > 0 ? roles : [{ group: '' as PersonGroup, role: '' }]
    };
    for (const key of ['href', 'img', 'npub'] as const) {
      const link = storedLink(person[key]);
      if (link === undefined) delete migrated[key];
      else migrated[key] = link;
    }
    return migrated;
  }
  // Migrate old format (the editor always set both, so music / band stays here)
  const group = migratePersonGroup(text(person.group) || 'music');
  const role = text(person.role) || 'band';
  const migrated: Person = { name: storedName(person.name), roles: [{ group, role }] };
  const href = storedLink(person.href);
  const img = storedLink(person.img);
  if (href !== undefined) migrated.href = href;
  if (img !== undefined) migrated.img = img;
  return migrated;
}

// A stored person list that is not a list reads as empty, and an entry that is
// not an object (null, a list) is skipped: the generator runs forEach over the
// list and the editor maps it, so either one stopped the app at start or made
// Save throw.
const migratePersons = (persons: unknown): Person[] =>
  Array.isArray(persons) ? persons.filter(isRecord).map(person => migratePerson(person as OldPerson)) : [];

// A draft can hold the MSP split at an address that pays nobody now (isOldMspSupport).
function migrateSupportSplit(feed: { value?: unknown }): void {
  const recipients = isRecord(feed.value) && (feed.value as { recipients?: unknown }).recipients;
  if (!Array.isArray(recipients)) return;
  recipients.forEach((r, i) => {
    if (!isRecord(r)) return;
    const { name, address, split, fee } = r as ValueRecipient;
    if (isOldMspSupport(name, address)) {
      recipients[i] = { ...MSP_SUPPORT_RECIPIENT, split, type: 'lnaddress', ...(fee ? { fee } : {}) };
    }
  });
}

function migrateAlbum(album: Album & { persons?: unknown; tracks?: Array<{ persons?: unknown }> }): Album {
  // Migrate album-level persons
  album.persons = migratePersons(album.persons);
  migrateSupportSplit(album);
  // Migrate track-level persons and alternate versions. A track list that is not
  // a list reads as empty (the editor maps it), and a track that is not an
  // object is skipped, as a damaged person is.
  album.tracks = Array.isArray(album.tracks)
    ? album.tracks.filter(isRecord).map(track => {
      track.persons = migratePersons(track.persons);
      migrateSupportSplit(track as Track);
      return migrateStoredAlternateEnclosures(track as Track, album.op3);
    })
    : [];
  return migrateStoredLocations(album as Album);
}

/**
 * Safely get an item from localStorage with JSON parsing
 */
function getItem<T>(key: string): T | null {
  try {
    const stored = localStorage.getItem(key);
    if (stored) {
      return JSON.parse(stored) as T;
    }
  } catch (e) {
    console.error(`Failed to load from localStorage (${key}):`, e);
  }
  return null;
}

/**
 * A stored draft that is not a plain object (a hand edit, or another script on
 * this origin) reads as no draft: the migration sets fields on it, which throws
 * on a string or a boolean, at store load, before the app starts.
 */
function getDraft<T>(key: string): T | null {
  const draft = getItem<unknown>(key);
  return isRecord(draft) ? (draft as T) : null;
}

/**
 * Safely set an item in localStorage with JSON stringification
 */
function setItem<T>(key: string, value: T): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    console.error(`Failed to save to localStorage (${key}):`, e);
    return false;
  }
}

/**
 * Safely remove an item from localStorage
 */
function removeItem(key: string): boolean {
  try {
    localStorage.removeItem(key);
    return true;
  } catch (e) {
    console.error(`Failed to remove from localStorage (${key}):`, e);
    return false;
  }
}

// Album storage operations
export const albumStorage = {
  load: (): Album | null => {
    const album = getDraft<Album>(STORAGE_KEYS.ALBUM_DATA);
    return album ? migrateAlbum(album) : null;
  },
  save: (album: Album): boolean => setItem(STORAGE_KEYS.ALBUM_DATA, album),
  clear: (): boolean => removeItem(STORAGE_KEYS.ALBUM_DATA)
};

// Video feed storage operations
export const videoStorage = {
  load: (): Album | null => {
    const album = getDraft<Album>(STORAGE_KEYS.VIDEO_DATA);
    return album ? migrateAlbum(album) : null;
  },
  save: (album: Album): boolean => setItem(STORAGE_KEYS.VIDEO_DATA, album),
  clear: (): boolean => removeItem(STORAGE_KEYS.VIDEO_DATA)
};

// Publisher feed storage operations
export const publisherStorage = {
  load: (): PublisherFeed | null => {
    const feed = getDraft<PublisherFeed>(STORAGE_KEYS.PUBLISHER_DATA);
    if (!feed) return null;
    feed.persons = migratePersons(feed.persons);
    migrateSupportSplit(feed);
    return migrateStoredLocations(feed);
  },
  save: (feed: PublisherFeed): boolean => setItem(STORAGE_KEYS.PUBLISHER_DATA, feed),
  clear: (): boolean => removeItem(STORAGE_KEYS.PUBLISHER_DATA)
};

// The feeds this browser has opened, for the track GUID warning (knownFeeds.ts)
export const knownFeedsStorage = {
  load: (): KnownFeed[] => parseKnownFeeds(getItem<unknown>(STORAGE_KEYS.KNOWN_FEEDS)),
  save: (known: KnownFeed[]): boolean => setItem(STORAGE_KEYS.KNOWN_FEEDS, known)
};

// Feed type storage operations
export const feedTypeStorage = {
  load: (): FeedType => {
    const stored = getItem<FeedType>(STORAGE_KEYS.FEED_TYPE);
    return stored && ['album', 'video', 'publisher'].includes(stored) ? stored : 'album';
  },
  save: (feedType: FeedType): boolean => setItem(STORAGE_KEYS.FEED_TYPE, feedType)
};

// Nostr user storage operations
export const nostrUserStorage = {
  load: (): NostrUser | null => getItem<NostrUser>(STORAGE_KEYS.NOSTR_USER),
  save: (user: NostrUser): boolean => setItem(STORAGE_KEYS.NOSTR_USER, user),
  clear: (): boolean => removeItem(STORAGE_KEYS.NOSTR_USER)
};

// First-visit welcome modal (WelcomeModal.tsx). Shown once per browser.
export const welcomeStorage = {
  // True when the modal has already shown here, and also when localStorage cannot
  // be read: a browser that blocks storage would otherwise get it on every load.
  hasSeen: (): boolean => {
    try {
      return localStorage.getItem(STORAGE_KEYS.WELCOME_SEEN) !== null;
    } catch {
      return true;
    }
  },
  markSeen: (): boolean => setItem(STORAGE_KEYS.WELCOME_SEEN, true)
};

// Hosted feed info type (re-exported from hostedFeed)
export interface HostedFeedInfo {
  feedId: string;
  editToken: string;
  createdAt: number;
  lastUpdated: number;
  ownerPubkey?: string;     // Nostr pubkey if linked
  linkedAt?: number;        // When Nostr was linked
  ownerEmailHash?: string;  // Keyed HMAC of owner email if claimed via email
  emailLinkedAt?: number;   // When the email was linked
  isDraft?: boolean;        // True when hosted without PI/podping notification
  // Podcast Index feed id, as reported by /api/hosted on the last non-draft save.
  // Cached here because PI can only be searched by podcastGuid *after* it crawls
  // the feed, so a just-registered feed is otherwise unfindable until then.
  podcastIndexId?: number;
}

// Hosted feed storage operations
export const hostedFeedStorage = {
  load: (podcastGuid: string): HostedFeedInfo | null =>
    getItem<HostedFeedInfo>(`${STORAGE_KEYS.HOSTED_PREFIX}${podcastGuid}`),

  save: (podcastGuid: string, info: HostedFeedInfo): boolean =>
    setItem(`${STORAGE_KEYS.HOSTED_PREFIX}${podcastGuid}`, info),

  clear: (podcastGuid: string): boolean =>
    removeItem(`${STORAGE_KEYS.HOSTED_PREFIX}${podcastGuid}`)
};

// Pending hosted credentials (temporary storage during import)
export const pendingHostedStorage = {
  load: (): HostedFeedInfo | null => getItem<HostedFeedInfo>(STORAGE_KEYS.PENDING_HOSTED),
  save: (info: HostedFeedInfo): boolean => setItem(STORAGE_KEYS.PENDING_HOSTED, info),
  clear: (): boolean => removeItem(STORAGE_KEYS.PENDING_HOSTED)
};

// Email auth session (magic-link). The session JWT is opaque; emailHash identifies the account.
export interface EmailSessionInfo {
  session: string;    // signed session JWT sent as X-Email-Session: Bearer <session>
  emailHash: string;  // server-issued opaque account id
  email?: string;     // the address the user typed, kept locally for display only
  createdAt: number;
}

export const emailSessionStorage = {
  load: (): EmailSessionInfo | null => getItem<EmailSessionInfo>(STORAGE_KEYS.EMAIL_SESSION),
  save: (info: EmailSessionInfo): boolean => setItem(STORAGE_KEYS.EMAIL_SESSION, info),
  clear: (): boolean => removeItem(STORAGE_KEYS.EMAIL_SESSION)
};
