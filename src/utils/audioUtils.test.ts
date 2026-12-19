import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getAudioMimeType, isKnownAudioFormat, hhmmssToSeconds, detectMediaSize, measureMediaSize, resolveMediaSize, AUDIO_FILE_TYPES, AUDIO_EXTENSION_LIST } from './audioUtils';
import { __resetMediaSizeApiForTests } from './mediaSizeApi';

describe('getAudioMimeType', () => {
  it('detects mp3 as audio/mpeg', () => {
    expect(getAudioMimeType('https://example.com/track.mp3')).toBe('audio/mpeg');
  });

  it('detects flac as audio/flac', () => {
    expect(getAudioMimeType('https://example.com/track.flac')).toBe('audio/flac');
  });

  it('detects wav as audio/wav', () => {
    expect(getAudioMimeType('https://example.com/track.wav')).toBe('audio/wav');
  });

  it('detects m4a as audio/x-m4a', () => {
    expect(getAudioMimeType('https://example.com/track.m4a')).toBe('audio/x-m4a');
  });

  it('detects aac as audio/aac', () => {
    expect(getAudioMimeType('https://example.com/track.aac')).toBe('audio/aac');
  });

  it('detects ogg as audio/ogg', () => {
    expect(getAudioMimeType('https://example.com/track.ogg')).toBe('audio/ogg');
  });

  it('detects opus as audio/opus', () => {
    expect(getAudioMimeType('https://example.com/track.opus')).toBe('audio/opus');
  });

  it('detects aiff as audio/aiff', () => {
    expect(getAudioMimeType('https://example.com/track.aiff')).toBe('audio/aiff');
  });

  it('is case-insensitive', () => {
    expect(getAudioMimeType('https://example.com/Track.MP3')).toBe('audio/mpeg');
    expect(getAudioMimeType('https://example.com/Track.FLAC')).toBe('audio/flac');
  });

  it('ignores query strings and fragments', () => {
    expect(getAudioMimeType('https://example.com/track.mp3?token=abc')).toBe('audio/mpeg');
    expect(getAudioMimeType('https://example.com/track.flac#chapter1')).toBe('audio/flac');
  });

  it('falls back to audio/mpeg for unknown extensions', () => {
    expect(getAudioMimeType('https://example.com/track.xyz')).toBe('audio/mpeg');
    expect(getAudioMimeType('https://example.com/track')).toBe('audio/mpeg');
  });
});

describe('isKnownAudioFormat', () => {
  it('accepts common audio extensions', () => {
    expect(isKnownAudioFormat('https://example.com/a.mp3')).toBe(true);
    expect(isKnownAudioFormat('https://example.com/a.flac')).toBe(true);
    expect(isKnownAudioFormat('https://example.com/a.wav')).toBe(true);
    expect(isKnownAudioFormat('https://example.com/a.m4a')).toBe(true);
    expect(isKnownAudioFormat('https://example.com/a.aac')).toBe(true);
    expect(isKnownAudioFormat('https://example.com/a.ogg')).toBe(true);
    expect(isKnownAudioFormat('https://example.com/a.opus')).toBe(true);
    expect(isKnownAudioFormat('https://example.com/a.aiff')).toBe(true);
    expect(isKnownAudioFormat('https://example.com/a.aif')).toBe(true);
  });

  it('rejects non-audio extensions', () => {
    expect(isKnownAudioFormat('https://example.com/a.mp4')).toBe(false);
    expect(isKnownAudioFormat('https://example.com/a.pdf')).toBe(false);
    expect(isKnownAudioFormat('https://example.com/a')).toBe(false);
  });

  it('handles query strings and fragments', () => {
    expect(isKnownAudioFormat('https://example.com/a.mp3?x=1')).toBe(true);
    expect(isKnownAudioFormat('https://example.com/a.mp4?x=1')).toBe(false);
  });
});

describe('hhmmssToSeconds', () => {
  it('parses HH:MM:SS', () => {
    expect(hhmmssToSeconds('01:02:03')).toBe(3723);
  });

  it('parses MM:SS and bare seconds', () => {
    expect(hhmmssToSeconds('04:20')).toBe(260);
    expect(hhmmssToSeconds('45')).toBe(45);
  });

  it('returns null for empty, zero, or unparseable input', () => {
    expect(hhmmssToSeconds('')).toBeNull();
    expect(hhmmssToSeconds(undefined)).toBeNull();
    expect(hhmmssToSeconds('00:00:00')).toBeNull();
    expect(hhmmssToSeconds('not a duration')).toBeNull();
  });
});

describe('detectMediaSize', () => {
  const withFetch = async (impl: unknown, run: () => Promise<void>) => {
    const original = globalThis.fetch;
    globalThis.fetch = impl as typeof fetch;
    try { await run(); } finally { globalThis.fetch = original; }
  };

  const headResponse = (ok: boolean, contentLength: string | null) => async () => ({
    ok,
    headers: { get: (name: string) => (name === 'content-length' ? contentLength : null) }
  });

  it('reads Content-Length from a HEAD response', async () => {
    await withFetch(headResponse(true, '74784'), async () => {
      expect(await detectMediaSize('https://example.com/a.mp3')).toBe(74784);
    });
  });

  it('rejects implausibly small sizes rather than trusting them', async () => {
    await withFetch(headResponse(true, '33'), async () => {
      expect(await detectMediaSize('https://example.com/a.mp3')).toBeNull();
    });
  });

  it('returns null when the header is absent or the response is not ok', async () => {
    await withFetch(headResponse(true, null), async () => {
      expect(await detectMediaSize('https://example.com/a.mp3')).toBeNull();
    });
    await withFetch(headResponse(false, '74784'), async () => {
      expect(await detectMediaSize('https://example.com/a.mp3')).toBeNull();
    });
  });

  it('never rejects when the host blocks the request', async () => {
    await withFetch(async () => { throw new TypeError('Failed to fetch'); }, async () => {
      await expect(detectMediaSize('https://example.com/a.mp3')).resolves.toBeNull();
    });
  });
});

describe('measureMediaSize and resolveMediaSize', () => {
  const originalFetch = globalThis.fetch;
  beforeEach(() => __resetMediaSizeApiForTests());
  afterEach(() => { globalThis.fetch = originalFetch; });

  const FILE = 'https://artist.example/tracks/direct/1/2.flac';
  const API = `/api/media-size?url=${encodeURIComponent(FILE)}`;

  /** The browser's HEAD to the host, then the request to MSP's own server. */
  const serve = (host: () => Response | Promise<Response>, api: () => Response | Promise<Response>) => {
    const calls: string[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      return url.startsWith('/api/') ? api() : host();
    }) as typeof fetch;
    return calls;
  };
  const corsBlocked = () => { throw new TypeError('Failed to fetch'); };
  const json = (body: unknown, init?: ResponseInit) => () => new Response(JSON.stringify(body), init);

  it('uses what the browser reads and does not ask the server', async () => {
    const calls = serve(() => new Response(null, { headers: { 'content-length': '74784' } }), json({ bytes: 1 }));
    expect(await resolveMediaSize(FILE, 240)).toEqual({ bytes: 74784, guess: false });
    expect(calls).toEqual([`HEAD ${FILE}`]);
  });

  it.each([
    'https://exa',
    'https://user:secret@artist.example/a.mp3',
    'ftp://artist.example/a.mp3',
    'https://',
    'not an address'
  ])('never sends %s to the server', async url => {
    const calls = serve(corsBlocked, json({ bytes: 41_667_743, type: 'audio/mpeg' }));
    expect((await resolveMediaSize(url, 211)).guess).toBe(true);
    expect(calls.filter(call => call.includes('/api/'))).toEqual([]);
  });

  it('asks the server when the browser is blocked (Bandzoogle: no CORS on the first hop)', async () => {
    const calls = serve(corsBlocked, json({ bytes: 41_667_743, type: 'audio/x-flac' }));
    expect(await resolveMediaSize(FILE, 211)).toEqual({ bytes: 41_667_743, guess: false });
    expect(calls).toEqual([`HEAD ${FILE}`, `GET ${API}`]);
  });

  it('asks the server when the host refuses HEAD', async () => {
    serve(() => new Response(null, { status: 403 }), json({ bytes: 41_667_743, type: null }));
    expect(await measureMediaSize(FILE)).toBe(41_667_743);
  });

  it('guesses from the duration, and says so, when the server does not know either', async () => {
    serve(corsBlocked, json({ bytes: null, type: null }));
    // 240 s at 128 kbps => 240 * 16000 bytes
    expect(await resolveMediaSize(FILE, 240)).toEqual({ bytes: 3_840_000, guess: true });
    expect(await measureMediaSize(FILE)).toBeNull();
  });

  it('guesses a generic size with no duration', async () => {
    serve(corsBlocked, corsBlocked);
    expect(await resolveMediaSize(FILE, null)).toEqual({ bytes: 5_000_000, guess: true });
  });

  it.each([
    ['no such route', () => new Response('<html>', { status: 404 })],
    ['a page instead of JSON', () => new Response('<html>')],
    ['a refusal', json({ error: 'Invalid URL' }, { status: 400 })],
    ['a size that is not a number', json({ bytes: '41667743' })],
    ['a size too small to be a file', json({ bytes: 33 })],
    ['an answer with no size', json({})]
  ])('does not trust the server on %s', async (_name, api) => {
    serve(corsBlocked, api);
    expect(await measureMediaSize(FILE)).toBeNull();
  });

  it('stops asking the server after a 429 until it may ask again', async () => {
    vi.useFakeTimers();
    try {
      const calls = serve(corsBlocked, () => new Response('{}', { status: 429, headers: { 'retry-after': '30' } }));
      expect(await measureMediaSize(FILE)).toBeNull();
      expect(await measureMediaSize(FILE)).toBeNull();
      expect(calls.filter(c => c.includes('/api/'))).toHaveLength(1);
      vi.advanceTimersByTime(30_001);
      await measureMediaSize(FILE);
      expect(calls.filter(c => c.includes('/api/'))).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never sends the server a URL that is not http(s)', async () => {
    const calls = serve(corsBlocked, json({ bytes: 5000 }));
    expect(await measureMediaSize('ipfs://abc')).toBeNull();
    expect(calls.some(c => c.includes('/api/'))).toBe(false);
  });

  it('measures one URL once at a time, and again later', async () => {
    const calls = serve(corsBlocked, json({ bytes: 5000 }));
    expect(await Promise.all([measureMediaSize(FILE), measureMediaSize(` ${FILE} `)])).toEqual([5000, 5000]);
    expect(calls).toHaveLength(2);
    await measureMediaSize(FILE);
    expect(calls).toHaveLength(4);
  });
});

describe('AUDIO_FILE_TYPES', () => {
  it('lists every type getAudioMimeType can produce, once, MP3 first', () => {
    const produced = ['mp3', 'm4a', 'm4b', 'aac', 'flac', 'wav', 'opus', 'oga', 'ogg', 'aiff', 'aif', 'wma', 'unknown']
      .map(ext => getAudioMimeType(`https://example.com/a.${ext}`));
    const listed = AUDIO_FILE_TYPES.map(t => t.value);
    expect(new Set(listed).size).toBe(listed.length);
    expect(new Set(produced)).toEqual(new Set(listed));
    expect(AUDIO_FILE_TYPES[0]).toEqual({ value: 'audio/mpeg', label: 'MP3 (audio/mpeg)' });
    expect(AUDIO_FILE_TYPES.find(t => t.value === 'audio/aiff')!.label).toBe('AIFF / AIF (audio/aiff)');
  });

  it('names the MIME type, so audio/mp4 does not read as an M4B-only type', () => {
    expect(AUDIO_FILE_TYPES.find(t => t.value === 'audio/mp4')!.label).toBe('M4B (audio/mp4)');
  });
});

describe('AUDIO_EXTENSION_LIST', () => {
  it('names every extension isKnownAudioFormat accepts', () => {
    expect(AUDIO_EXTENSION_LIST).toBe('mp3, m4a, m4b, aac, flac, wav, opus, oga, ogg, aiff, aif, wma');
    for (const ext of AUDIO_EXTENSION_LIST.split(', ')) {
      expect(isKnownAudioFormat(`https://example.com/a.${ext}`)).toBe(true);
    }
  });
});
