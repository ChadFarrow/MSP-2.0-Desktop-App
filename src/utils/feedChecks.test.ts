import { describe, it, expect } from 'vitest';
import {
  getSaveBlockers,
  formatSaveBlockers,
  getShouldFixIssues,
  isUuidGuid,
  issueLocationLabel,
  type FeedSnapshot,
  type SaveTarget
} from './feedChecks';
import { createEmptyAlbum, createEmptyVideoAlbum, createEmptyPublisherFeed, createEmptyTrack } from '../types/feed';
import type { Album, PublisherFeed, Track, ValueRecipient } from '../types/feed';
import { getValueRecipientErrors } from './valueValidation';

const UUID = 'c7d1b2a0-1111-4222-8333-444455556666';

/**
 * A verbatim copy of the inline block SaveModal.handleSave carried before the
 * rules moved to feedChecks.ts. Pinned here so the move can be proven to change
 * nothing for the existing targets.
 */
function legacyErrors(album: Album, publisherFeed: PublisherFeed | null, feedType: string, mode: string): string[] {
  const isPublisherMode = feedType === 'publisher';
  const isVideoMode = feedType === 'video';
  const errors: string[] = [];
  if (isPublisherMode && publisherFeed) {
    if (!publisherFeed.author?.trim()) errors.push('Artist Name');
    if (!publisherFeed.title?.trim()) errors.push('Catalog Title');
    if (!publisherFeed.description?.trim()) errors.push('Description');
    if (!publisherFeed.podcastGuid?.trim()) errors.push('Publisher GUID');
    errors.push(...getValueRecipientErrors(publisherFeed.value?.recipients, 'Value recipient'));
  } else {
    const isNostrMusicMode = mode === 'nostrMusic';
    if (!album.author?.trim()) errors.push('Artist/Band');
    if (!album.title?.trim()) errors.push('Album Title');
    if (!isNostrMusicMode && !album.description?.trim()) errors.push('Description');
    if (!album.imageUrl?.trim()) errors.push('Album Art URL');
    if (!album.language?.trim()) errors.push('Language');
    if (!album.podcastGuid?.trim()) errors.push('Podcast GUID');
    errors.push(...getValueRecipientErrors(album.value?.recipients, 'Value recipient'));
    const itemLabel = isVideoMode ? 'Video' : 'Track';
    const urlLabel = isVideoMode ? 'Video URL' : 'MP3 URL';
    album.tracks.forEach((track, i) => {
      if (!track.title?.trim()) errors.push(`${itemLabel} ${i + 1} Title`);
      if (!isNostrMusicMode && !track.duration?.trim()) errors.push(`${itemLabel} ${i + 1} Duration`);
      if (!track.enclosureUrl?.trim()) errors.push(`${itemLabel} ${i + 1} ${urlLabel}`);
      if (!isNostrMusicMode && !track.enclosureLength?.trim()) errors.push(`${itemLabel} ${i + 1} File Size`);
      errors.push(...getValueRecipientErrors(track.value?.recipients, `${itemLabel} ${i + 1} value recipient`));
    });
  }
  return errors;
}

const recipient = (partial: Partial<ValueRecipient>): ValueRecipient => ({
  name: 'Artist', address: 'artist@getalby.com', split: 90, type: 'lnaddress', ...partial
});

const track = (partial: Partial<Track> = {}, n = 1): Track => ({
  ...createEmptyTrack(n),
  title: `Song ${n}`,
  duration: '00:03:45',
  enclosureUrl: `https://example.com/${n}.mp3`,
  // Not a size MSP would guess for this duration (3,600,000).
  enclosureLength: '4100000',
  ...partial
});

// A feed that passes every check.
const goodAlbum = (): Album => ({
  ...createEmptyAlbum(),
  author: 'Artist',
  title: 'Album',
  description: 'About it',
  link: 'https://artist.example',
  imageUrl: 'https://example.com/art.jpg',
  language: 'en',
  podcastGuid: UUID,
  value: { type: 'lightning', method: 'keysend', recipients: [recipient({})] },
  tracks: [
    track({ pubDate: 'Sat, 01 Feb 2025 00:02:00 GMT' }, 1),
    track({ pubDate: 'Sat, 01 Feb 2025 00:01:00 GMT' }, 2)
  ]
});

const albumFeed = (album: Album, feedType: 'album' | 'video' = 'album'): FeedSnapshot => ({ feedType, album, publisherFeed: null });

const publisherFeedSnapshot = (publisher: PublisherFeed): FeedSnapshot => ({
  feedType: 'publisher', album: createEmptyAlbum(), publisherFeed: publisher
});

const goodPublisher = (): PublisherFeed => ({
  ...createEmptyPublisherFeed(),
  author: 'Label',
  title: 'Catalog',
  description: 'About the label',
  link: 'https://label.example',
  podcastGuid: UUID,
  value: { type: 'lightning', method: 'keysend', recipients: [recipient({ name: 'Label' })] }
});

const codes = (issues: { code: string }[]) => issues.map(issue => issue.code);
const labels = (feed: FeedSnapshot, target: SaveTarget) =>
  getSaveBlockers(feed, target).map(issue => issue.saveLabel);

describe('getSaveBlockers parity with the old SaveModal gate', () => {
  const brokenAlbum = (): Album => ({
    ...createEmptyAlbum(),
    language: '',
    value: { type: 'lightning', method: 'keysend', recipients: [recipient({ split: 0, name: 'Zero' })] },
    tracks: [
      { ...createEmptyTrack(1), duration: '' },
      track({ value: { type: 'lightning', method: 'keysend', recipients: [recipient({ split: NaN, name: '' , address: 'x@y.z' })] } }, 2)
    ]
  });

  const fixtures: [string, FeedSnapshot][] = [
    ['empty album', albumFeed(createEmptyAlbum())],
    ['broken album', albumFeed(brokenAlbum())],
    ['good album', albumFeed(goodAlbum())],
    ['broken video', albumFeed({ ...createEmptyVideoAlbum(), tracks: [{ ...createEmptyTrack(1), duration: '' }] }, 'video')],
    ['empty publisher', publisherFeedSnapshot({ ...createEmptyPublisherFeed(), podcastGuid: '' })],
    ['publisher with a zero split', publisherFeedSnapshot({
      ...goodPublisher(),
      value: { type: 'lightning', method: 'keysend', recipients: [recipient({ split: 0 })] }
    })],
    ['publisher mode without a publisher feed falls back to the album rules', { feedType: 'publisher', album: brokenAlbum(), publisherFeed: null }]
  ];

  for (const [name, feed] of fixtures) {
    for (const target of ['publish', 'nostrMusic'] as const) {
      it(`${name} — ${target}`, () => {
        const legacy = legacyErrors(feed.album, feed.publisherFeed, feed.feedType, target);
        expect(labels(feed, target)).toEqual(legacy);
        if (legacy.length > 0) {
          expect(formatSaveBlockers(getSaveBlockers(feed, target))).toBe(`Missing required fields: ${legacy.join(', ')}`);
        }
      });
    }
  }

  it('reports nothing for a complete feed', () => {
    expect(getSaveBlockers(albumFeed(goodAlbum()), 'hostedCreate')).toEqual([]);
    expect(getSaveBlockers(publisherFeedSnapshot(goodPublisher()), 'hostedCreate')).toEqual([]);
  });

  it('ties track issues to the track id, not its position', () => {
    const album = goodAlbum();
    album.tracks[1].title = '';
    const [issue] = getSaveBlockers(albumFeed(album), 'publish');
    expect(issue).toMatchObject({ code: 'track-missing-title', trackId: album.tracks[1].id, saveLabel: 'Track 2 Title' });
  });
});

describe('the UUID rule for Host on MSP', () => {
  it('accepts upper- and lowercase UUIDs', () => {
    expect(isUuidGuid(UUID)).toBe(true);
    expect(isUuidGuid(UUID.toUpperCase())).toBe(true);
  });

  it('rejects anything else, including a UUID with stray spaces', () => {
    expect(isUuidGuid('my-album-1')).toBe(false);
    expect(isUuidGuid(` ${UUID}`)).toBe(false);
    expect(isUuidGuid(`${UUID} `)).toBe(false);
  });

  it('blocks only hostedCreate', () => {
    const feed = albumFeed({ ...goodAlbum(), podcastGuid: 'my-album-1' });
    expect(getSaveBlockers(feed, 'publish')).toEqual([]);
    expect(getSaveBlockers(feed, 'nostrMusic')).toEqual([]);
    expect(labels(feed, 'hostedCreate')).toEqual(['Podcast GUID (must be a UUID to host on MSP)']);
  });

  it('labels the publisher GUID as such', () => {
    const feed = publisherFeedSnapshot({ ...goodPublisher(), podcastGuid: 'label-1' });
    expect(labels(feed, 'hostedCreate')).toEqual(['Publisher GUID (must be a UUID to host on MSP)']);
  });

  it('reports an empty GUID once, as missing', () => {
    const feed = albumFeed({ ...goodAlbum(), podcastGuid: '' });
    expect(labels(feed, 'hostedCreate')).toEqual(['Podcast GUID']);
  });
});

describe('the Save targets nest', () => {
  const feeds: FeedSnapshot[] = [
    albumFeed(createEmptyAlbum()),
    albumFeed({ ...goodAlbum(), podcastGuid: 'not-a-uuid', description: '' }),
    albumFeed({ ...createEmptyVideoAlbum(), tracks: [createEmptyTrack(1)] }, 'video'),
    publisherFeedSnapshot({ ...createEmptyPublisherFeed(), podcastGuid: 'x' })
  ];

  it('nostrMusic ⊆ publish ⊆ hostedCreate', () => {
    for (const feed of feeds) {
      const nostr = labels(feed, 'nostrMusic');
      const publish = labels(feed, 'publish');
      const hosted = labels(feed, 'hostedCreate');
      expect(publish).toEqual(expect.arrayContaining(nostr));
      expect(hosted).toEqual(expect.arrayContaining(publish));
    }
  });
});

describe('getShouldFixIssues', () => {
  it('finds nothing in a healthy feed', () => {
    expect(getShouldFixIssues(albumFeed(goodAlbum()))).toEqual([]);
    expect(getShouldFixIssues(publisherFeedSnapshot(goodPublisher()))).toEqual([]);
  });

  it('flags a zero or unreadable duration, but leaves an empty one to the Save gate', () => {
    const album = goodAlbum();
    album.tracks[0].duration = '00:00:00';
    album.tracks[1].duration = '';
    const issues = getShouldFixIssues(albumFeed(album));
    expect(codes(issues)).toEqual(['duration-zero']);
    expect(issues[0].trackId).toBe(album.tracks[0].id);
  });

  it('flags a file size that is a guess, until it is measured, and never blocks a save for it', () => {
    const album = goodAlbum();
    const size = (fields: Partial<Track>) => {
      album.tracks[0] = { ...album.tracks[0], ...fields };
      return getShouldFixIssues(albumFeed(album)).filter(i => i.code === 'track-size-guess');
    };
    expect(size({ enclosureLength: '3373227', enclosureLengthGuess: true })).toEqual([expect.objectContaining({
      level: 'should', area: 'tracks', trackId: album.tracks[0].id,
      message: expect.stringContaining('File size 3.4 MB: this size is a guess.')
    })]);
    expect(getSaveBlockers(albumFeed(album), 'hostedCreate')).toEqual([]);
    expect(size({ enclosureLength: '41667743', enclosureLengthGuess: false })).toEqual([]);
    // An empty size is the Save gate's.
    expect(size({ enclosureLength: '', enclosureLengthGuess: true })).toEqual([]);
  });

  it('flags the second of two tracks sharing a GUID', () => {
    const album = goodAlbum();
    album.tracks[1].guid = album.tracks[0].guid;
    const issues = getShouldFixIssues(albumFeed(album));
    expect(codes(issues)).toEqual(['guid-duplicate']);
    expect(issues[0].trackId).toBe(album.tracks[1].id);
    expect(issues[0].message).toContain('Track 1');
  });

  it('flags a track that has the GUID of a track in another known feed, and only then', () => {
    const album = goodAlbum();
    const known = [{ podcastGuid: 'other-feed', title: 'Old single', tracks: [{ guid: album.tracks[1].guid, title: 'Old song' }] }];
    const issues = getShouldFixIssues({ ...albumFeed(album), knownFeeds: known });
    expect(codes(issues)).toEqual(['guid-other-feed']);
    expect(issues[0].trackId).toBe(album.tracks[1].id);
    expect(issues[0].message).toContain('"Old song" in the feed "Old single"');
    // The feed's own GUIDs, and no known feeds at all.
    expect(getShouldFixIssues({ ...albumFeed(album), knownFeeds: [...known, { podcastGuid: album.podcastGuid, title: 'This', tracks: album.tracks }] })).toEqual([]);
    expect(getShouldFixIssues(albumFeed(album))).toEqual([]);
  });

  it('never blocks a save for a GUID of another feed', () => {
    const album = goodAlbum();
    const known = [{ podcastGuid: 'other-feed', title: '', tracks: [{ guid: album.tracks[0].guid, title: '' }] }];
    for (const target of ['publish', 'nostrMusic', 'hostedCreate'] as const) {
      expect(getSaveBlockers({ ...albumFeed(album), knownFeeds: known }, target)).toEqual([]);
    }
  });

  it('flags spaces, missing schemes and http in media URLs', () => {
    const album = goodAlbum();
    album.tracks[0].enclosureUrl = 'https://example.com/my song.mp3';
    album.tracks[1].enclosureUrl = 'example.com/2.mp3';
    album.imageUrl = 'http://example.com/art.jpg';
    expect(codes(getShouldFixIssues(albumFeed(album)))).toEqual(['url-http', 'url-whitespace', 'url-scheme']);
  });

  it('flags track art URLs too', () => {
    const album = goodAlbum();
    album.tracks[0].trackArtUrl = 'http://example.com/t.jpg';
    expect(codes(getShouldFixIssues(albumFeed(album)))).toEqual(['url-http']);
  });

  it('flags an audio type in a video feed only', () => {
    const album = goodAlbum();
    expect(getShouldFixIssues(albumFeed(album))).toEqual([]);
    expect(codes(getShouldFixIssues(albumFeed(album, 'video')))).toEqual(['video-audio-type', 'video-audio-type']);
    album.tracks.forEach(t => { t.enclosureType = 'video/mp4'; });
    expect(getShouldFixIssues(albumFeed(album, 'video'))).toEqual([]);
  });

  it('flags the non-spec application/srt lyrics type when a lyrics URL is set', () => {
    const album = goodAlbum();
    album.tracks[0].transcriptType = 'application/srt';
    expect(getShouldFixIssues(albumFeed(album))).toEqual([]);
    album.tracks[0].transcriptUrl = 'https://example.com/1.srt';
    expect(codes(getShouldFixIssues(albumFeed(album)))).toEqual(['transcript-type']);
    album.tracks[0].transcriptType = 'application/x-subrip';
    expect(getShouldFixIssues(albumFeed(album))).toEqual([]);
  });

  it('flags an alternate version with no URL, and checks the URL it has', () => {
    const album = goodAlbum();
    album.tracks[0].alternateEnclosures = [{ id: 'a', type: 'audio/flac', title: 'Lossless', sources: [{ uri: ' ' }] }];
    const issues = getShouldFixIssues(albumFeed(album));
    expect(codes(issues)).toEqual(['alt-enclosure-no-url']);
    expect(issues[0].message).toContain('Alternate version 1 ("Lossless")');
    album.tracks[0].alternateEnclosures[0].sources = [{ uri: 'http://example.com/1.flac' }];
    expect(codes(getShouldFixIssues(albumFeed(album)))).toEqual(['url-http']);
  });

  it('does not check imported mirrors, which have no field to fix them in', () => {
    // ipfs:// is a valid <podcast:source>; flagging it would leave the user
    // nothing to do but delete the whole version.
    const album = goodAlbum();
    album.tracks[0].alternateEnclosures = [{
      id: 'a', type: 'audio/flac',
      sources: [{ uri: 'https://example.com/1.flac' }, { uri: 'ipfs://bafymirror' }, { uri: 'http://mirror.example.com/1.flac' }]
    }];
    expect(getShouldFixIssues(albumFeed(album))).toEqual([]);
  });

  it('skips alternate versions in a video feed, whose editor has no field for them yet', () => {
    const album = { ...goodAlbum(), medium: 'video' as const, tracks: [{ ...goodAlbum().tracks[0], enclosureType: 'video/mp4', enclosureUrl: 'https://example.com/1.mp4' }] };
    album.tracks[0].alternateEnclosures = [{ id: 'a', type: 'video/mp4', length: 'big', sources: [{ uri: 'http://example.com/1.webm' }] }];
    expect(getShouldFixIssues(albumFeed(album, 'video'))).toEqual([]);
  });

  it('skips them too for a video feed loaded into the album slot, as the editor does', () => {
    // Load from Nostr puts any feed in the album slot; the editor goes by medium.
    const album = { ...goodAlbum(), medium: 'video' as const };
    album.tracks[0].alternateEnclosures = [{ id: 'a', type: 'video/mp4', length: 'big', sources: [{ uri: 'http://example.com/1.webm' }] }];
    expect(codes(getShouldFixIssues(albumFeed(album))).filter(code => code.startsWith('alt-') || code.startsWith('url-'))).toEqual([]);
  });

  it('accepts an ipfs:// version URL, but not one with no scheme', () => {
    const album = goodAlbum();
    album.tracks[0].alternateEnclosures = [{ id: 'a', type: 'audio/flac', sources: [{ uri: 'ipfs://bafyexample' }] }];
    expect(getShouldFixIssues(albumFeed(album))).toEqual([]);
    album.tracks[0].alternateEnclosures[0].sources = [{ uri: 'example.com/1.flac' }];
    expect(codes(getShouldFixIssues(albumFeed(album)))).toEqual(['url-scheme']);
  });

  it('flags an alternate File Size that is not a number of bytes', () => {
    const album = goodAlbum();
    album.tracks[0].alternateEnclosures = [{ id: 'a', type: 'audio/flac', length: '31 MB', sources: [{ uri: 'https://example.com/1.flac' }] }];
    expect(codes(getShouldFixIssues(albumFeed(album)))).toEqual(['alt-enclosure-length']);
    album.tracks[0].alternateEnclosures[0].length = '31200000';
    expect(getShouldFixIssues(albumFeed(album))).toEqual([]);
  });

  it('flags a music video Height that is not a number of pixels', () => {
    const album = goodAlbum();
    album.tracks[0].alternateEnclosures = [{ id: 'a', type: 'video/mp4', height: '1080p', sources: [{ uri: 'https://example.com/1.mp4' }] }];
    const issues = getShouldFixIssues(albumFeed(album));
    expect(codes(issues)).toEqual(['alt-enclosure-height']);
    expect(issues[0].message).toContain('"1080p"');
    album.tracks[0].alternateEnclosures[0].height = '1080';
    expect(getShouldFixIssues(albumFeed(album))).toEqual([]);
  });

  it('does not check the height of an audio version, which has no Height field', () => {
    const album = goodAlbum();
    album.tracks[0].alternateEnclosures = [{ id: 'a', type: 'audio/flac', height: 'n/a', sources: [{ uri: 'https://example.com/1.flac' }] }];
    expect(getShouldFixIssues(albumFeed(album))).toEqual([]);
  });

  it('flags an alternate version whose own URL is blank, even with other addresses', () => {
    // The generator leaves such a version out, so the check must say so.
    const album = goodAlbum();
    album.tracks[0].alternateEnclosures = [{ id: 'a', type: 'audio/flac', sources: [{ uri: '' }, { uri: 'https://mirror.example.com/1.flac' }] }];
    expect(codes(getShouldFixIssues(albumFeed(album)))).toEqual(['alt-enclosure-no-url']);
  });

  it('flags a missing channel link on album and publisher feeds', () => {
    expect(codes(getShouldFixIssues(albumFeed({ ...goodAlbum(), link: '' })))).toEqual(['channel-link-missing']);
    expect(codes(getShouldFixIssues(publisherFeedSnapshot({ ...goodPublisher(), link: ' ' })))).toEqual(['channel-link-missing']);
  });

  it('points at the track order banner', () => {
    const album = goodAlbum();
    album.tracks.reverse();
    const issues = getShouldFixIssues(albumFeed(album));
    expect(codes(issues)).toEqual(['track-order']);
    expect(issues[0].message).toContain('Fix track numbers');
  });

  it('points a video feed at the pub date fix', () => {
    const album = { ...goodAlbum(), medium: 'video' as const };
    album.tracks.reverse();
    const issues = getShouldFixIssues(albumFeed(album));
    expect(codes(issues)).toEqual(['track-order']);
    expect(issues[0].message).toContain('Fix pub dates');
  });

  it('does not flag a music track whose date is newer than the tracks above it', () => {
    // A track added later carries its real release date; apps order an album by track number.
    const album = goodAlbum();
    album.tracks[album.tracks.length - 1].pubDate = 'Sun, 20 Dec 2026 17:41:06 GMT';
    expect(getShouldFixIssues(albumFeed(album))).toEqual([]);
  });

  it('never flags an empty field the Save gate already reports', () => {
    const feed = albumFeed({ ...createEmptyAlbum(), link: 'https://a.example', tracks: [{ ...createEmptyTrack(1), duration: '' }] });
    const should = getShouldFixIssues(feed);
    expect(should).toEqual([]);
  });

  describe('catalog albums on Wavlake or Fountain', () => {
    const remote = (title: string, feedUrl: string) => ({ feedGuid: `${title}-guid`, feedUrl, title, medium: 'music' });
    const MSP = remote('On MSP', 'https://musicsideproject.com/api/hosted/27735a10-3775-503d-b038-70b4b7d536ab.xml');
    const SELF = remote('Self-hosted', 'https://headstarts.uk/msp/longy/Lady/Lady-You-Shot-Me.xml');

    it('flags Wavlake and Fountain catalog albums in one item', () => {
      const publisher = {
        ...goodPublisher(),
        remoteItems: [
          remote('iMerica', 'https://wavlake.com/feed/music/ac9d7848-0cd0-4f3e-bc51-37d76ecc79cf'),
          remote('Potential', 'https://www.wavlake.com/feed/139015e5-9123-48bd-9b5b-0a085915d8ac'),
          remote('NMNU', 'https://feeds.fountain.fm/WmsWR5Ohttd6cuxfRdHt'),
          MSP,
          SELF
        ]
      };
      const issues = getShouldFixIssues(publisherFeedSnapshot(publisher)).filter(i => i.code === 'publisher-item-platform');
      expect(issues).toHaveLength(1);
      expect(issues[0].area).toBe('catalog');
      expect(issues[0].level).toBe('should');
      expect(issues[0].message).toContain('3 catalog albums');
      for (const title of ['iMerica', 'Potential', 'NMNU']) expect(issues[0].message).toContain(title);
    });

    it('lists at most three titles', () => {
      const titles = 'ABCDEFGHIJK'.split('');
      const publisher = {
        ...goodPublisher(),
        remoteItems: titles.map(t => remote(t, `https://wavlake.com/feed/music/${t}`))
      };
      const [issue] = getShouldFixIssues(publisherFeedSnapshot(publisher)).filter(i => i.code === 'publisher-item-platform');
      expect(issue.message).toContain('A, B, C and 8 more');
    });

    it('does not flag MSP or self-hosted albums', () => {
      const publisher = { ...goodPublisher(), remoteItems: [MSP, SELF] };
      expect(codes(getShouldFixIssues(publisherFeedSnapshot(publisher)))).not.toContain('publisher-item-platform');
    });
  });
});

describe('issueLocationLabel', () => {
  it('names a track by its current position', () => {
    const album = goodAlbum();
    const issue = { code: 'duration-zero' as const, level: 'should' as const, area: 'tracks' as const, message: '', trackId: album.tracks[1].id };
    expect(issueLocationLabel(issue, albumFeed(album))).toBe('Track 2');
    album.tracks.reverse();
    expect(issueLocationLabel(issue, albumFeed(album))).toBe('Track 1');
    expect(issueLocationLabel(issue, albumFeed(album, 'video'))).toBe('Video 1');
  });

  it('falls back to the area when the track is gone', () => {
    const issue = { code: 'duration-zero' as const, level: 'should' as const, area: 'tracks' as const, message: '', trackId: 'gone' };
    expect(issueLocationLabel(issue, albumFeed(goodAlbum()))).toBe('Tracks');
  });

  it('names sections per feed type', () => {
    const issue = { code: 'missing-title' as const, level: 'must' as const, area: 'feed' as const, message: '' };
    expect(issueLocationLabel(issue, albumFeed(goodAlbum()))).toBe('Album Info');
    expect(issueLocationLabel(issue, albumFeed(goodAlbum(), 'video'))).toBe('Video Info');
    expect(issueLocationLabel(issue, publisherFeedSnapshot(goodPublisher()))).toBe('Publisher Info');
  });
});

describe('catalog rows with no Feed GUID (#181)', () => {
  it('blocks the save and names the row', () => {
    const publisher = { ...goodPublisher(), remoteItems: [{ feedGuid: 'aaaa', medium: 'music' }, { feedGuid: '', medium: 'music' }] };
    const issues = getSaveBlockers(publisherFeedSnapshot(publisher), 'hostedCreate');
    expect(codes(issues)).toEqual(['catalog-missing-guid']);
    expect(issues[0].saveLabel).toBe('Catalog feed 2 Feed GUID');
  });

  it('passes a catalog whose rows all have one', () => {
    const publisher = { ...goodPublisher(), remoteItems: [{ feedGuid: 'aaaa' }] };
    expect(getSaveBlockers(publisherFeedSnapshot(publisher), 'hostedCreate')).toEqual([]);
  });
});
