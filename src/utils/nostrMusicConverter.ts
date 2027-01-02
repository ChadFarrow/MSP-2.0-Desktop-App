import type { Album, Track, ValueRecipient, ValueBlock, Person, PersonGroup } from '../types/feed';
import type { NostrMusicTrackInfo, NostrMusicAlbumGroup, NostrZapSplit, NostrEvent } from '../types/nostr';
import { COMMUNITY_SUPPORT_RECIPIENTS, createEmptyAlbum, createEmptyTrack, DEFAULT_SUGGESTED_AMOUNT, isOldMspSupport, MSP_SUPPORT_RECIPIENT } from '../types/feed';
import { fetchNostrProfile } from './nostrSync';
import { areValueBlocksStrictEqual } from './comparison';
import { parseReleasedDate } from './dateUtils';
import { OP3_PREFIX_RE } from './xmlParser';
import { detectAddressType, isLightningAddress } from './addressUtils';

// Kind 36787 for Nostr music tracks
const MUSIC_TRACK_KIND = 36787;

// Infer person group from role string
function inferPersonGroup(role: string): PersonGroup {
  const roleLower = role.toLowerCase();

  if (/vocal|sing|voice/i.test(roleLower)) return 'music';
  if (/guitar|bass|drum|keyboard|instrument|beat/i.test(roleLower)) return 'music';
  if (/write|lyric|compos/i.test(roleLower)) return 'writing';
  if (/produc|engineer|mix|master/i.test(roleLower)) return 'audio production';
  if (/art|design|photo|video|visual|cover/i.test(roleLower)) return 'visuals';

  return 'misc.';
}

// Parse credits string into Person array
function parseCreditsToPersons(credits: string): Person[] {
  const persons: Person[] = [];
  const lines = credits.split('\n').filter(l => l.trim());

  for (const line of lines) {
    // Try to parse "Name: Role" format
    const colonIndex = line.indexOf(':');
    if (colonIndex > 0) {
      const name = line.substring(0, colonIndex).trim();
      const role = line.substring(colonIndex + 1).trim().toLowerCase();

      // Map common roles to person groups
      const group = inferPersonGroup(role);

      persons.push({
        name,
        roles: [{ group, role: role || 'contributor' }]
      });
    }
  }

  return persons;
}

// Build description from track content
function buildTrackDescription(track: NostrMusicTrackInfo): string {
  const parts: string[] = [];

  if (track.content.lyrics) {
    parts.push(track.content.lyrics);
  }

  if (track.content.license) {
    parts.push(`License: ${track.content.license}`);
  }

  return parts.join('\n\n');
}

type Payee = Pick<ValueRecipient, 'name' | 'address' | 'type'>;

// A profile is any JSON its owner wrote
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

// Who a zap tag pays, as a feed can say it. A Lightning address is taken as it is, and
// MSP's own support addresses get their names back, so the editor still sees support
// splits. A Nostr key is not a Lightning node: sats reach its owner at the Lightning
// address of their profile. With none, the key stays, so the payee and their split are
// not lost, and the Save gate asks for an address (getValueRecipientErrors). Never leave
// the address empty: the editor takes such a row for a blank one and may drop it.
async function resolvePayee(zapped: string, fetchProfiles: boolean): Promise<Payee> {
  if (isLightningAddress(zapped)) {
    const support = COMMUNITY_SUPPORT_RECIPIENTS.find(r => r.address === zapped);
    return { name: support?.name ?? zapped, address: zapped, type: 'lnaddress' };
  }
  const profile = fetchProfiles ? await fetchNostrProfile(zapped) : null;
  const lud16 = text(profile?.lud16);
  const address = isLightningAddress(lud16) ? lud16 : zapped;
  return {
    name: text(profile?.display_name) || text(profile?.name) || `${zapped.substring(0, 8)}...`,
    address,
    type: detectAddressType(address)
  };
}

// Every payee the tracks name, by the value of its zap tag. Asked once per album: a
// profile that loads for one track and not for the next would split the same people.
async function resolvePayees(tracks: NostrMusicTrackInfo[], fetchProfiles: boolean): Promise<Map<string, Payee>> {
  const zapped = [...new Set(tracks.flatMap(track => track.zapSplits.map(zap => zap.pubkey)))];
  const payees = await Promise.all(zapped.map(key => resolvePayee(key, fetchProfiles)));
  return new Map(zapped.map((key, i) => [key, payees[i]]));
}

// Convert zap splits to ValueBlock
function buildValueBlockFromZaps(zaps: NostrZapSplit[], payees: Map<string, Payee>): ValueBlock {
  return {
    type: 'lightning',
    method: 'keysend',
    suggested: DEFAULT_SUGGESTED_AMOUNT,
    recipients: zaps.map(zap => ({ ...payees.get(zap.pubkey)!, split: zap.splitPercentage }))
  };
}

// Build aggregate value block from all tracks' zap splits
function buildAggregateValueBlock(tracks: NostrMusicTrackInfo[], payees: Map<string, Payee>): ValueBlock {
  // Collect all unique zap recipients across tracks
  const zapMap = new Map<string, NostrZapSplit>();

  for (const track of tracks) {
    for (const zap of track.zapSplits) {
      if (!zapMap.has(zap.pubkey)) {
        zapMap.set(zap.pubkey, zap);
      }
    }
  }

  return buildValueBlockFromZaps(Array.from(zapMap.values()), payees);
}

// Convert individual NostrMusicTrackInfo to Track
function convertNostrTrackToTrack(
  nostrTrack: NostrMusicTrackInfo,
  fallbackNumber: number,
  albumValueBlock: ValueBlock,
  payees: Map<string, Payee>
): Track {
  const track = createEmptyTrack(nostrTrack.trackNumber || fallbackNumber);

  track.title = nostrTrack.title;
  track.enclosureUrl = nostrTrack.url;
  track.trackNumber = nostrTrack.trackNumber || fallbackNumber;
  // The artist's own number, as an RSS import sets it: without it, REMOVE_TRACK reads the
  // track as not numbered and closes the gap (4 and 6 become 1 and 2).
  track.episode = track.trackNumber;
  track.guid = nostrTrack.dTag;

  // Build description from content
  track.description = buildTrackDescription(nostrTrack);

  // Set duration and explicit
  if (nostrTrack.duration) {
    track.duration = nostrTrack.duration;
  }
  if (nostrTrack.explicit) {
    track.explicit = true;
  }

  // Set track art
  if (nostrTrack.imageUrl) {
    track.trackArtUrl = nostrTrack.imageUrl;
  }

  // Parse release date
  if (nostrTrack.released) {
    track.pubDate = parseReleasedDate(nostrTrack.released);
  }

  // Build track-specific value block if different from album
  if (nostrTrack.zapSplits.length > 0) {
    const trackValue = buildValueBlockFromZaps(nostrTrack.zapSplits, payees);

    // The splits count too: the same people can share another track differently
    if (!areValueBlocksStrictEqual(trackValue, albumValueBlock)) {
      track.value = trackValue;
      track.overrideValue = true;
    }
  }

  // Parse credits into persons if available
  if (nostrTrack.content.credits) {
    track.persons = parseCreditsToPersons(nostrTrack.content.credits);
    track.overridePersons = track.persons.length > 0;
  }

  return track;
}

// Convert NostrMusicAlbumGroup to Album type
export async function convertNostrMusicToAlbum(
  albumGroup: NostrMusicAlbumGroup,
  fetchProfiles = true
): Promise<Album> {
  const album = createEmptyAlbum();

  // Album-level fields
  album.title = albumGroup.albumName;
  album.author = albumGroup.artist;
  album.imageUrl = albumGroup.imageUrl || '';
  album.imageTitle = albumGroup.albumName;

  // Infer description from first track with content
  const trackWithDesc = albumGroup.tracks.find(t => t.content.lyrics || t.content.credits);
  if (trackWithDesc?.content.credits) {
    album.description = `Credits: ${trackWithDesc.content.credits}`;
  }

  // Set language from first track
  const trackWithLang = albumGroup.tracks.find(t => t.language);
  if (trackWithLang) {
    album.language = trackWithLang.language || 'en';
  }

  // Collect all unique genres as categories
  const allGenres = new Set<string>();
  for (const track of albumGroup.tracks) {
    track.genres.forEach(g => allGenres.add(g));
  }
  album.categories = Array.from(allGenres).slice(0, 5);

  // Build aggregate value block from all zap splits
  const payees = await resolvePayees(albumGroup.tracks, fetchProfiles);
  const aggregateValueBlock = buildAggregateValueBlock(albumGroup.tracks, payees);
  if (aggregateValueBlock.recipients.length > 0) {
    album.value = aggregateValueBlock;
  }

  // Convert tracks
  album.tracks = albumGroup.tracks.map((track, index) =>
    convertNostrTrackToTrack(track, index + 1, aggregateValueBlock, payees)
  );

  // Detect OP3 prefix on track URLs and preserve it
  if (album.tracks.some(t => OP3_PREFIX_RE.test(t.enclosureUrl))) {
    album.op3 = true;
  }

  return album;
}

// Parse content field for lyrics, credits, license
export function parseNostrMusicContent(content: string): { lyrics?: string; credits?: string; license?: string } {
  const result: { lyrics?: string; credits?: string; license?: string } = {};

  if (!content || !content.trim()) return result;

  // Split by known section headers
  const sections = content.split(/\n\n(?=Lyrics:|Credits:|License:)/i);

  for (const section of sections) {
    const trimmed = section.trim();

    if (trimmed.toLowerCase().startsWith('lyrics:')) {
      result.lyrics = trimmed.substring(7).trim();
    } else if (trimmed.toLowerCase().startsWith('credits:')) {
      result.credits = trimmed.substring(8).trim();
    } else if (trimmed.toLowerCase().startsWith('license:')) {
      result.license = trimmed.substring(8).trim();
    } else if (!result.lyrics && trimmed) {
      // If no section header and no lyrics yet, treat as lyrics
      result.lyrics = trimmed;
    }
  }

  return result;
}

// Parse a raw kind 36787 Nostr event into NostrMusicTrackInfo
export function parseNostrMusicEvent(event: NostrEvent): NostrMusicTrackInfo | null {
  const getTag = (name: string): string | undefined =>
    event.tags.find(t => t[0] === name)?.[1];

  const dTag = getTag('d');
  const title = getTag('title');
  const url = getTag('url');

  // Required fields
  if (!dTag || !title || !url) return null;

  // Parse genres from 't' tags (exclude the "music" discriminator tag)
  const genres = event.tags
    .filter(t => t[0] === 't')
    .map(t => t[1])
    .filter(v => v && v !== 'music');

  // Parse duration (must be numeric) and explicit
  const rawDuration = getTag('duration');
  const duration = rawDuration && /^\d+$/.test(rawDuration) ? rawDuration : undefined;
  const explicit = getTag('explicit');

  // Parse zap splits from 'zap' tags: ["zap", key, relay, split] (NIP-57), and
  // ["zap", Lightning address, split], which is how MSP writes an address (buildZapTags).
  const zapSplits: NostrZapSplit[] = event.tags
    .filter(t => t[0] === 'zap')
    .map(t => {
      const noRelay = t.length === 3 && isLightningAddress(t[1]);
      return {
        // A tag has no name, so only the old address that was MSP's alone moves to the address of today.
        pubkey: isOldMspSupport('', t[1]) ? MSP_SUPPORT_RECIPIENT.address : t[1] || '',
        relay: (!noRelay && t[2]) || undefined,
        splitPercentage: parseInt(noRelay ? t[2] : t[3]) || 0
      };
    })
    .filter(z => z.pubkey && z.splitPercentage > 0);

  // Parse content for lyrics, credits, license
  const parsedContent = parseNostrMusicContent(event.content);

  return {
    id: event.id || '',
    dTag,
    title,
    artist: getTag('artist') || 'Unknown Artist',
    album: getTag('album') || 'Singles',
    trackNumber: parseInt(getTag('track_number') || '1') || 1,
    url,
    imageUrl: getTag('image'),
    released: getTag('released'),
    language: getTag('language'),
    duration: duration || undefined,
    explicit: explicit === 'true' || undefined,
    genres,
    zapSplits,
    content: parsedContent,
    createdAt: event.created_at
  };
}

// Parse raw Nostr event JSON and convert to Album
export async function parseNostrEventJson(
  jsonString: string,
  fetchProfiles = true
): Promise<Album> {
  let event: NostrEvent;

  try {
    event = JSON.parse(jsonString);
  } catch {
    throw new Error('Invalid JSON format');
  }

  // Validate it's a music track event
  if (event.kind !== MUSIC_TRACK_KIND) {
    throw new Error(`Invalid event kind: expected ${MUSIC_TRACK_KIND}, got ${event.kind}`);
  }

  const trackInfo = parseNostrMusicEvent(event);
  if (!trackInfo) {
    throw new Error('Failed to parse music track event: missing required tags (d, title, url)');
  }

  // Create an album group with a single track
  const albumGroup: NostrMusicAlbumGroup = {
    albumName: trackInfo.album,
    artist: trackInfo.artist,
    imageUrl: trackInfo.imageUrl,
    tracks: [trackInfo]
  };

  return convertNostrMusicToAlbum(albumGroup, fetchProfiles);
}
