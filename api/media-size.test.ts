import { describe, it, expect, vi, beforeEach } from 'vitest';
import { USER_AGENT } from './_utils/userAgent';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

const mockLookup = vi.fn();
vi.mock('node:dns/promises', () => ({ lookup: (...args: unknown[]) => mockLookup(...args) }));

const PUBLIC_V4 = [{ address: '93.184.216.34', family: 4 }];
const SIZE = 41_667_743;

// What an artist's host on Bandzoogle does: a first hop with no CORS headers that
// redirects to a signed S3 link, which refuses HEAD and answers a ranged GET.
const FIRST_HOP = 'https://artist.example/tracks/direct/1/2.flac';
const SIGNED = 'https://bucket.s3.example/2.flac?X-Amz-Signature=abc';

function createMockReqRes(method: string, query: Record<string, string | string[] | undefined>, headers: Record<string, string> = {}) {
  const req = { method, query, body: undefined, headers } as never;
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
    end: vi.fn().mockReturnThis(),
    setHeader: vi.fn().mockReturnThis()
  } as never;
  return { req, res } as { req: never; res: ReturnType<typeof vi.fn> & Record<string, ReturnType<typeof vi.fn>> };
}

/** A response whose body must never be read, only cancelled. */
function response(status: number, headers: Record<string, string> = {}) {
  const read = vi.fn(async () => ({ done: true, value: undefined }));
  const cancel = vi.fn(async () => {});
  const all = new Headers(headers);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: all,
    body: { cancel, getReader: () => ({ read, cancel }) },
    text: vi.fn(async () => 'secret body'),
    read,
    cancel
  };
}

function serve(map: Record<string, () => unknown>) {
  mockFetch.mockImplementation(async (url: string) => {
    const make = map[url];
    if (!make) throw new Error(`unexpected fetch: ${url}`);
    return make();
  });
}

async function ask(url: string, headers: Record<string, string> = {}) {
  const { default: handler } = await import('./media-size');
  const { req, res } = createMockReqRes('GET', { url }, headers);
  await handler(req, res);
  return { status: res.status.mock.calls.at(-1)?.[0], body: res.json.mock.calls.at(-1)?.[0], res };
}

const UNKNOWN = { bytes: null, type: null };

beforeEach(async () => {
  vi.clearAllMocks();
  mockFetch.mockReset();
  vi.resetModules();
  mockLookup.mockReset();
  mockLookup.mockResolvedValue(PUBLIC_V4);
  const { __resetRateLimiterForTests } = await import('./_utils/rateLimiter');
  __resetRateLimiterForTests();
});

describe('/api/media-size', () => {
  it('reads the total through a redirect to a signed link, with a one-byte GET', async () => {
    const file = response(206, { 'content-range': `bytes 0-0/${SIZE}`, 'content-length': '1', 'content-type': 'audio/x-flac' });
    serve({ [FIRST_HOP]: () => response(302, { location: SIGNED, 'content-type': 'text/html' }), [SIGNED]: () => file });

    const { status, body } = await ask(FIRST_HOP);
    expect(status).toBe(200);
    expect(body).toEqual({ bytes: SIZE, type: 'audio/x-flac' });

    expect(mockFetch.mock.calls.map(c => c[0])).toEqual([FIRST_HOP, SIGNED]);
    for (const [, init] of mockFetch.mock.calls) {
      expect(init.method ?? 'GET').toBe('GET');
      expect(init.redirect).toBe('manual');
      expect(init.headers).toEqual({
        Accept: '*/*',
        Range: 'bytes=0-0',
        'User-Agent': USER_AGENT
      });
    }
    expect(file.cancel).toHaveBeenCalled();
    expect(file.read).not.toHaveBeenCalled();
    expect(file.text).not.toHaveBeenCalled();
  });

  it('uses Content-Length when the host ignores the range, and does not download the file', async () => {
    const file = response(200, { 'content-length': String(SIZE), 'content-type': 'audio/mpeg' });
    serve({ [FIRST_HOP]: () => file });
    expect((await ask(FIRST_HOP)).body).toEqual({ bytes: SIZE, type: 'audio/mpeg' });
    expect(file.cancel).toHaveBeenCalled();
    expect(file.read).not.toHaveBeenCalled();
  });

  it('takes a file with a generic type or with none', async () => {
    serve({ [FIRST_HOP]: () => response(206, { 'content-range': 'bytes 0-0/5000', 'content-type': 'binary/octet-stream' }) });
    expect((await ask(FIRST_HOP)).body).toEqual({ bytes: 5000, type: 'binary/octet-stream' });
    serve({ [FIRST_HOP]: () => response(206, { 'content-range': 'bytes 0-0/5000' }) });
    expect((await ask(FIRST_HOP)).body).toEqual({ bytes: 5000, type: null });
  });

  it('returns only bytes and type: no status, URL, body or other header', async () => {
    serve({
      [FIRST_HOP]: () => response(302, { location: SIGNED }),
      [SIGNED]: () => response(206, { 'content-range': 'bytes 0-0/5000', 'content-type': 'audio/flac; x="<script>"', 'set-cookie': 'a=b', 'x-secret': 's' })
    });
    const { body, res } = await ask(FIRST_HOP);
    expect(body).toEqual({ bytes: 5000, type: 'audio/flac' });
    const sent = JSON.stringify([res.setHeader.mock.calls, body]);
    for (const leak of ['secret', 'script', 'cookie', 'Amz']) expect(sent).not.toContain(leak);
  });

  it.each([
    ['403', () => response(403, { 'content-length': '5000', 'content-type': 'audio/flac' })],
    ['404', () => response(404, { 'content-length': '5000' })],
    ['500', () => response(500)],
    ['416 (an empty file)', () => response(416, { 'content-range': 'bytes */0' })],
    ['206 with an unknown total', () => response(206, { 'content-range': 'bytes 0-0/*', 'content-length': '1' })],
    ['206 with no Content-Range', () => response(206, { 'content-length': '1' })],
    ['200 with no Content-Length', () => response(200, { 'content-type': 'audio/mpeg' })],
    ['a size past what JSON can hold', () => response(206, { 'content-range': 'bytes 0-0/99999999999999999999' })],
    ['an HTML page (a login or error page)', () => response(200, { 'content-length': '5000', 'content-type': 'text/html; charset=utf-8' })],
    ['JSON', () => response(200, { 'content-length': '5000', 'content-type': 'application/json' })],
    ['a type that is not a type', () => response(200, { 'content-length': '5000', 'content-type': '"><b>' })],
    ['a compressed body', () => response(200, { 'content-length': '5000', 'content-type': 'audio/wav', 'content-encoding': 'gzip' })],
    ['a redirect to nowhere', () => response(302)],
    ['a failed connection', () => { throw new TypeError('fetch failed'); }]
  ])('says it does not know for %s', async (_name, make) => {
    serve({ [FIRST_HOP]: make });
    const { status, body } = await ask(FIRST_HOP);
    expect(status).toBe(200);
    expect(body).toEqual(UNKNOWN);
  });

  it('stops at a redirect loop', async () => {
    serve({ [FIRST_HOP]: () => response(302, { location: FIRST_HOP }) });
    expect((await ask(FIRST_HOP)).body).toEqual(UNKNOWN);
    expect(mockFetch.mock.calls.length).toBeLessThanOrEqual(6);
  });

  it('gives up after a short timeout', async () => {
    vi.useFakeTimers();
    try {
      mockFetch.mockImplementation((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
        init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }));
      const { default: handler } = await import('./media-size');
      const { req, res } = createMockReqRes('GET', { url: FIRST_HOP });
      const done = handler(req, res);
      await vi.advanceTimersByTimeAsync(8_000);
      await done;
      expect(res.json).toHaveBeenCalledWith(UNKNOWN);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('refuses to fetch', () => {
    it.each([
      'http://127.0.0.1/a.mp3',
      'http://localhost/a.mp3',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.8/a.mp3',
      'http://[::1]/a.mp3',
      'http://192.168.0.81/a.mp3'
    ])('a private address: %s', async url => {
      expect((await ask(url)).body).toEqual(UNKNOWN);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('a public name that resolves to a private address', async () => {
      mockLookup.mockResolvedValue([{ address: '169.254.169.254', family: 4 }]);
      expect((await ask('https://evil.example/a.mp3')).body).toEqual(UNKNOWN);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it.each(['http://169.254.169.254/a.mp3', 'file:///etc/passwd', 'ftp://files.example/a.mp3'])('a redirect to %s', async location => {
      serve({ [FIRST_HOP]: () => response(302, { location }) });
      expect((await ask(FIRST_HOP)).body).toEqual(UNKNOWN);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('a redirect to a name that resolves to a private address', async () => {
      mockLookup.mockImplementation(async (host: string) =>
        host === 'inside.example' ? [{ address: '10.0.0.8', family: 4 }] : PUBLIC_V4);
      serve({ [FIRST_HOP]: () => response(302, { location: 'https://inside.example/a.mp3' }) });
      expect((await ask(FIRST_HOP)).body).toEqual(UNKNOWN);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it.each([
      '',
      'not a url',
      'file:///etc/passwd',
      'ftp://files.example/a.mp3',
      'data:audio/mpeg;base64,AAAA',
      'https://user:pass@artist.example/a.mp3',
      `https://artist.example/${'a'.repeat(2048)}.mp3`
    ])('a URL that is not a plain web address: %s', async url => {
      expect((await ask(url)).status).toBe(400);
      expect(mockFetch).not.toHaveBeenCalled();
      expect(mockLookup).not.toHaveBeenCalled();
    });

    it('a method other than GET', async () => {
      const { default: handler } = await import('./media-size');
      const { req, res } = createMockReqRes('POST', { url: FIRST_HOP });
      await handler(req, res);
      expect(res.status).toHaveBeenCalledWith(405);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('the same url parameter twice', async () => {
      const { default: handler } = await import('./media-size');
      const { req, res } = createMockReqRes('GET', { url: [FIRST_HOP, FIRST_HOP] });
      await handler(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
    });
  });

  it('drops credentials in a redirect', async () => {
    serve({
      [FIRST_HOP]: () => response(302, { location: 'https://user:pass@cdn.example/a.flac' }),
      'https://cdn.example/a.flac': () => response(206, { 'content-range': 'bytes 0-0/5000' })
    });
    expect((await ask(FIRST_HOP)).body).toEqual({ bytes: 5000, type: null });
  });

  it('forwards nothing from the caller', async () => {
    serve({ [FIRST_HOP]: () => response(206, { 'content-range': 'bytes 0-0/5000' }) });
    await ask(FIRST_HOP, { cookie: 'session=1', authorization: 'Nostr abc', range: 'bytes=0-999999' });
    expect(Object.keys(mockFetch.mock.calls[0][1].headers)).toEqual(['Accept', 'Range', 'User-Agent']);
  });

  it('limits one address, on its own budget', async () => {
    serve({ [FIRST_HOP]: () => response(206, { 'content-range': 'bytes 0-0/5000' }) });
    const { checkRateLimit } = await import('./_utils/rateLimiter');
    checkRateLimit('verify-feed-url:203.0.113.5', { limit: 1, windowMs: 1000 });

    const from = { 'x-forwarded-for': '203.0.113.5' };
    for (let i = 0; i < 120; i++) expect((await ask(FIRST_HOP, from)).status).toBe(200);
    const refused = await ask(FIRST_HOP, from);
    expect(refused.status).toBe(429);
    expect(refused.res.setHeader).toHaveBeenCalledWith('Retry-After', expect.any(Number));
    expect((await ask(FIRST_HOP, { 'x-forwarded-for': '203.0.113.6' })).status).toBe(200);
  });

  it('answers the desktop app and no other site', async () => {
    serve({ [FIRST_HOP]: () => response(206, { 'content-range': 'bytes 0-0/5000' }) });
    const app = await ask(FIRST_HOP, { origin: 'tauri://localhost' });
    expect(app.res.setHeader).toHaveBeenCalledWith('Access-Control-Allow-Origin', 'tauri://localhost');
    const other = await ask(FIRST_HOP, { origin: 'https://evil.example' });
    expect(other.res.setHeader.mock.calls.some(c => c[0] === 'Access-Control-Allow-Origin')).toBe(false);
  });
});
