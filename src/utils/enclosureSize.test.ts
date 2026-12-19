import { describe, it, expect } from 'vitest';
import { createEmptyAlbum, createEmptyTrack, type Track } from '../types/feed';
import { generateRssFeed } from './xmlGenerator';
import { parseRssFeed } from './xmlParser';
import { enclosureUrlChange, formatMegabytes, isGuessedSize, OPENED_GUESS_LIMIT, tracksToMeasure, withEnclosureMeasured } from './enclosureSize';

const OLD = 'https://artist.example/old.mp3';
const NEW = 'https://artist.example/new.flac';

const track = (fields: Partial<Track> = {}): Track => ({
  ...createEmptyTrack(1),
  id: 't1',
  title: 'Song',
  enclosureUrl: OLD,
  enclosureLength: '4000000',
  enclosureType: 'audio/mpeg',
  duration: '00:03:31',
  ...fields
});
const edit = (t: Track, url: string, type = 'audio/mpeg'): Track => ({ ...t, ...enclosureUrlChange(t, url, type) });
const measure = (t: Track, url: string, found: Parameters<typeof withEnclosureMeasured>[2]): Track =>
  ({ ...t, ...withEnclosureMeasured(t, url, found) });

// Sara Jade's feed, Dec 2026: a 41,667,743 byte FLAC of 210.8 s listed as MSP's guess.
const published = track({ enclosureUrl: NEW, enclosureType: 'audio/flac', enclosureLength: '3373227', duration: '00:03:31' });

describe('enclosureUrlChange', () => {
  it('does not keep the old size for a new URL', () => {
    const next = edit(track(), NEW, 'audio/flac');
    expect(next).toMatchObject({ enclosureUrl: NEW, enclosureType: 'audio/flac', enclosureLength: '' });
  });

  it('drops the guess mark with the size', () => {
    expect(edit(track({ enclosureLengthGuess: true }), NEW).enclosureLengthGuess).toBeUndefined();
  });

  it('gives the size, mark and type back when the edit returns to the old URL', () => {
    const before = track({ enclosureType: 'audio/x-special', enclosureLengthGuess: true });
    let t = before;
    for (const url of [`${OLD}x`, `${OLD}xy`, `${OLD}x`, OLD]) t = edit(t, url);
    expect(t).toEqual({ ...before, originalEnclosure: undefined });
  });

  it('keeps everything when only the spaces around the URL change', () => {
    expect(edit(track(), ` ${OLD} `)).toMatchObject({ enclosureUrl: ` ${OLD} `, enclosureLength: '4000000' });
  });

  it('does not bring the old size back for an emptied field or a third URL', () => {
    expect(edit(edit(track(), NEW), '').enclosureLength).toBe('');
    expect(edit(edit(track(), NEW), 'https://artist.example/third.mp3').enclosureLength).toBe('');
    expect(edit(edit(track({ enclosureUrl: '' }), NEW), '').enclosureLength).toBe('');
  });

  it('after a measurement, the new file is the one to return to', () => {
    const measured = measure(edit(track(), NEW), NEW, { size: { bytes: 9_000_000, guess: false } });
    expect(measured.originalEnclosure).toBeUndefined();
    expect(edit(edit(measured, OLD), NEW).enclosureLength).toBe('9000000');
  });
});

describe('withEnclosureMeasured', () => {
  it('writes a measured size over a stated or guessed one', () => {
    expect(measure(published, NEW, { size: { bytes: 41_667_743, guess: false } }))
      .toMatchObject({ enclosureLength: '41667743', enclosureLengthGuess: false });
  });

  it('drops a result for a URL the track no longer has', () => {
    expect(withEnclosureMeasured(edit(track(), NEW), OLD, { duration: '00:01:00', size: { bytes: 5000, guess: false } })).toBeNull();
  });

  it('never replaces a known size with a guess', () => {
    expect(withEnclosureMeasured(track(), OLD, { size: { bytes: 1_600_000, guess: true } })).toBeNull();
    expect(withEnclosureMeasured(track({ enclosureLengthGuess: false }), OLD, { size: { bytes: 1_600_000, guess: true } })).toBeNull();
  });

  it('writes a guess where there is nothing, or another guess', () => {
    const guess = { size: { bytes: 1_600_000, guess: true } };
    expect(measure(track({ enclosureLength: '' }), OLD, guess)).toMatchObject({ enclosureLength: '1600000', enclosureLengthGuess: true });
    expect(measure(track({ enclosureLengthGuess: true }), OLD, guess)).toMatchObject({ enclosureLength: '1600000', enclosureLengthGuess: true });
  });

  it('changes nothing when the size is as known', () => {
    expect(withEnclosureMeasured(track({ enclosureLengthGuess: false }), OLD, { duration: '00:03:31', size: { bytes: 4_000_000, guess: false } })).toBeNull();
  });
});

describe('isGuessedSize', () => {
  it('reports the mark', () => {
    expect(isGuessedSize(track({ enclosureLengthGuess: true }))).toBe(true);
    expect(isGuessedSize(track({ enclosureLengthGuess: false }))).toBe(false);
    expect(isGuessedSize(track({ enclosureLengthGuess: true, enclosureLength: '' }))).toBe(false);
  });

  it('recognizes MSP\'s guess in a published feed, for lossless audio and video', () => {
    expect(isGuessedSize(published)).toBe(true);
    expect(isGuessedSize({ ...published, enclosureType: 'audio/x-wav' })).toBe(true);
    expect(isGuessedSize({ ...published, enclosureType: 'video/mp4' })).toBe(true);
    // The type may be the MP3 default; the file name says FLAC.
    expect(isGuessedSize({ ...published, enclosureType: 'audio/mpeg' })).toBe(true);
    expect(isGuessedSize({ ...published, enclosureLength: '5000000', duration: '' })).toBe(true);
  });

  it('is silent about a real size', () => {
    expect(isGuessedSize({ ...published, enclosureLength: '41667743' })).toBe(false);
    // A real 128 kbps MP3 is exactly as big as the guess.
    expect(isGuessedSize(track({ enclosureLength: '3373227' }))).toBe(false);
    // Measured, so not a guess, whatever it looks like.
    expect(isGuessedSize({ ...published, enclosureLengthGuess: false })).toBe(false);
    expect(isGuessedSize(track({ enclosureLength: '' }))).toBe(false);
  });
});

describe('tracksToMeasure', () => {
  it('picks tracks with no size and tracks whose size may be a guess', () => {
    const list = [
      track({ id: 'stated' }),
      track({ id: 'blank', enclosureLength: '' }),
      track({ id: 'guess', enclosureLength: '3373227' }),
      track({ id: 'marked', enclosureLengthGuess: true }),
      track({ id: 'measured', enclosureLength: '3373227', enclosureLengthGuess: false }),
      track({ id: 'no-file', enclosureUrl: '', enclosureLength: '' }),
      track({ id: 'not-web', enclosureUrl: 'ipfs://abc', enclosureLength: '' })
    ];
    expect(tracksToMeasure(list).map(t => t.id)).toEqual(['blank', 'guess', 'marked']);
  });

  it('measures at most OPENED_GUESS_LIMIT sizes that look like a guess', () => {
    const list = Array.from({ length: OPENED_GUESS_LIMIT + 50 }, (_, i) => track({ id: String(i), enclosureLength: '3373227' }));
    expect(tracksToMeasure([...list, track({ id: 'blank', enclosureLength: '' })])).toHaveLength(OPENED_GUESS_LIMIT + 1);
  });
});

describe('the feed XML', () => {
  it('carries no mark: the same bytes with and without it', () => {
    const album = (t: Track) => ({ ...createEmptyAlbum(), podcastGuid: 'b1f7a7a0-0000-4000-8000-000000000000', pubDate: 'Thu, 03 Dec 2026 00:00:00 GMT', lastBuildDate: 'Thu, 03 Dec 2026 00:00:00 GMT', tracks: [t] });
    const t = track({ guid: 'g' });
    const plain = generateRssFeed(album(t));
    const marked = generateRssFeed(album({ ...t, enclosureLengthGuess: true, originalEnclosure: { enclosureUrl: NEW, enclosureLength: '1', enclosureType: 'a/b' } }));
    const strip = (xml: string) => xml.replace(/<lastBuildDate>.*?<\/lastBuildDate>/, '');
    expect(strip(marked)).toBe(strip(plain));
    expect(parseRssFeed(marked).tracks[0].enclosureLengthGuess).toBeUndefined();
  });
});

describe('formatMegabytes', () => {
  it('rounds to one decimal', () => {
    expect(formatMegabytes('3373227')).toBe('3.4 MB');
  });
});
