/**
 * /api/feed/{npub}/{guid} against a relay on 127.0.0.1.
 *
 * The handler names its relays by their public addresses. The `ws` mock below sends
 * every one of those sockets to one local WebSocketServer, with the relay's host in
 * the query, so the server can answer each relay differently. The handler code, the
 * socket options it passes and the real `ws` client all run as deployed.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { WebSocketServer } from 'ws';
import type { AddressInfo } from 'node:net';
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey, nip19 } from 'nostr-tools';
import type { Event, EventTemplate } from 'nostr-tools';
import { USER_AGENT } from '../../_utils/userAgent.js';

const local = vi.hoisted(() => ({ port: 0 }));

vi.mock('ws', async (importOriginal) => {
  const mod = await importOriginal<typeof import('ws')>();
  class LocalRelaySocket extends mod.WebSocket {
    constructor(address: string | URL, ...rest: unknown[]) {
      const host = new URL(String(address)).host;
      // @ts-expect-error -- ws overloads the 2nd argument (protocols or options); pass both through as given.
      super(`ws://127.0.0.1:${local.port}/?relay=${encodeURIComponent(host)}`, ...rest);
    }
  }
  return { ...mod, default: LocalRelaySocket, WebSocket: LocalRelaySocket };
});

const { default: handler } = await import('./[guid].js');

const GUID = '6f1d2c3b-4a59-4e8f-9d0c-1b2a3c4d5e6f';
const OTHER_GUID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const FEED_URL = 'https://blossom.example.com/0123abcd.xml';
const NOW = Math.floor(Date.now() / 1000);

const secretKey = generateSecretKey();
const pubkey = getPublicKey(secretKey);
const npub = nip19.npubEncode(pubkey);

/** A pointer event as MSP's Save to Blossom publishes it, signed by `key`. */
function pointer(over: Partial<EventTemplate> = {}, key = secretKey): Event {
  return finalizeEvent(
    {
      kind: 1063,
      created_at: NOW,
      tags: [['url', FEED_URL], ['m', 'application/rss+xml'], ['d', GUID], ['client', 'MSP 2.0']],
      content: 'Album - Podcast RSS Feed',
      ...over
    },
    key
  );
}

// ---- the local relay ----

/** Events to send for a REQ, by relay host; '*' answers on every relay. */
const answers = new Map<string, unknown[]>();
const connections: { relay: string; userAgent: string | undefined }[] = [];
const filters: unknown[] = [];
let wss: WebSocketServer;

beforeAll(async () => {
  wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((resolve) => wss.once('listening', () => resolve()));
  local.port = (wss.address() as AddressInfo).port;

  wss.on('connection', (socket, req) => {
    const relay = new URL(req.url ?? '/', 'ws://local').searchParams.get('relay') ?? '';
    connections.push({ relay, userAgent: req.headers['user-agent'] });
    socket.on('error', () => {});
    socket.on('message', (data) => {
      const [type, subId, filter] = JSON.parse(String(data)) as [string, string, unknown];
      if (type !== 'REQ') return;
      filters.push(filter);
      for (const event of [...(answers.get('*') ?? []), ...(answers.get(relay) ?? [])]) {
        socket.send(JSON.stringify(['EVENT', subId, event]));
      }
      socket.send(JSON.stringify(['EOSE', subId]));
    });
  });
});

afterAll(async () => {
  for (const client of wss.clients) client.terminate();
  await new Promise<void>((resolve) => wss.close(() => resolve()));
});

beforeEach(() => {
  answers.clear();
  connections.length = 0;
  filters.length = 0;
});

// ---- the request ----

interface Result {
  status?: number;
  location?: string;
  body?: unknown;
}

async function get(npubParam: string, guidParam: string): Promise<Result> {
  const result: Result = {};
  const res = {
    status(code: number) { result.status = code; return res; },
    json(body: unknown) { result.body = body; return res; },
    setHeader() { return res; },
    redirect(code: number, url: string) { result.status = code; result.location = url; return res; }
  };
  await handler(
    { method: 'GET', query: { npub: npubParam, guid: guidParam }, headers: {} } as unknown as VercelRequest,
    res as unknown as VercelResponse
  );
  return result;
}

describe('/api/feed/{npub}/{guid}', () => {
  it('redirects to the url of the pointer event, with or without .xml', async () => {
    answers.set('*', [pointer()]);
    expect(await get(npub, GUID)).toMatchObject({ status: 302, location: FEED_URL });
    expect(await get(npub, `${GUID}.xml`)).toMatchObject({ status: 302, location: FEED_URL });
  });

  it('asks each relay for kind 1063 by this author and this d tag', async () => {
    await get(npub, GUID);
    expect(filters).toHaveLength(3);
    for (const filter of filters) {
      expect(filter).toMatchObject({ kinds: [1063], authors: [pubkey], '#d': [GUID] });
    }
  });

  it('follows the newest pointer event', async () => {
    const newer = 'https://blossom.example.com/4567cdef.xml';
    answers.set('relay.damus.io', [pointer()]);
    answers.set('nos.lol', [pointer({ created_at: NOW + 60, tags: [['url', newer], ['d', GUID]] })]);
    expect(await get(npub, GUID)).toMatchObject({ status: 302, location: newer });
  });

  it('gives 404 when no relay has the event', async () => {
    expect(await get(npub, GUID)).toMatchObject({ status: 404 });
  });

  describe('uses only an event that verifies', () => {
    it('not an event whose content changed after signing (id does not match)', async () => {
      const event = pointer();
      answers.set('*', [{ ...event, tags: [['url', 'https://other.example.com/x.xml'], ['d', GUID]] }]);
      const result = await get(npub, GUID);
      expect(result.status).toBe(404);
      expect(result.location).toBeUndefined();
    });

    it('not an event whose id matches but whose signature does not', async () => {
      const event = pointer();
      const changed = { ...event, tags: [['url', 'https://other.example.com/x.xml'], ['d', GUID]] };
      changed.id = getEventHash(changed);
      answers.set('*', [changed]);
      const result = await get(npub, GUID);
      expect(result.status).toBe(404);
      expect(result.location).toBeUndefined();
    });

    it('not an event of another author', async () => {
      answers.set('*', [pointer({}, generateSecretKey())]);
      const result = await get(npub, GUID);
      expect(result.status).toBe(404);
      expect(result.location).toBeUndefined();
    });

    it('not an event of another kind', async () => {
      answers.set('*', [pointer({ kind: 1 })]);
      const result = await get(npub, GUID);
      expect(result.status).toBe(404);
      expect(result.location).toBeUndefined();
    });

    it('not an event of another d tag, or with no d tag', async () => {
      answers.set('relay.damus.io', [pointer({ tags: [['url', FEED_URL], ['d', OTHER_GUID]] })]);
      answers.set('nos.lol', [pointer({ tags: [['url', FEED_URL]] })]);
      const result = await get(npub, GUID);
      expect(result.status).toBe(404);
      expect(result.location).toBeUndefined();
    });

    it('not a malformed event, and the handler still answers', async () => {
      const unsigned: Partial<Event> = { ...pointer() };
      delete unsigned.sig;
      answers.set('*', [null, 'event', 42, [], { ...pointer(), tags: 'd' }, { ...pointer(), created_at: 'now' }, unsigned]);
      const result = await get(npub, GUID);
      expect(result.status).toBe(404);
      expect(result.location).toBeUndefined();
    });

    it('a newer event that does not verify does not hide an older one that does', async () => {
      const event = pointer();
      const newerTags = [['url', 'https://other.example.com/x.xml'], ['d', GUID]];
      const forged = { ...pointer({ created_at: NOW + 600, tags: newerTags }), sig: event.sig };
      answers.set('relay.damus.io', [event]);
      answers.set('nos.lol', [forged]);
      answers.set('relay.primal.net', [forged, event]);
      expect(await get(npub, GUID)).toMatchObject({ status: 302, location: FEED_URL });
    });
  });

  describe('redirects only to an https url', () => {
    for (const url of ['http://blossom.example.com/0123abcd.xml', 'javascript:alert(1)', 'data:text/html,x', 'ftp://example.com/x.xml', 'not a url']) {
      it(`not to ${url}`, async () => {
        answers.set('*', [pointer({ tags: [['url', url], ['d', GUID]] })]);
        const result = await get(npub, GUID);
        expect(result.status).toBe(502);
        expect(result.location).toBeUndefined();
      });
    }

    it('gives 404 for an event with no url tag', async () => {
      answers.set('*', [pointer({ tags: [['d', GUID]] })]);
      expect(await get(npub, GUID)).toMatchObject({ status: 404 });
    });
  });

  it('reads no relay message over 1 MiB', async () => {
    answers.set('*', [pointer({ content: 'x'.repeat(1024 * 1024 + 1) })]);
    const result = await get(npub, GUID);
    expect(result.status).toBe(404);
    expect(result.location).toBeUndefined();
  });

  it('reads at most 20 messages from a relay', async () => {
    const unsigned: Partial<Event> = { ...pointer() };
    delete unsigned.sig;
    answers.set('*', [...Array.from({ length: 25 }, () => unsigned), pointer()]);
    const result = await get(npub, GUID);
    expect(result.status).toBe(404);
    expect(result.location).toBeUndefined();

    answers.set('*', [pointer(), ...Array.from({ length: 25 }, () => unsigned)]);
    expect(await get(npub, GUID)).toMatchObject({ status: 302, location: FEED_URL });
  });

  it('names MSP in the User-Agent of every relay socket', async () => {
    await get(npub, GUID);
    expect(connections.map((c) => c.relay).sort()).toEqual(['nos.lol', 'relay.damus.io', 'relay.primal.net']);
    for (const { userAgent } of connections) expect(userAgent).toBe(USER_AGENT);
  });

  describe('refuses bad parameters', () => {
    it('an npub with a bad checksum', async () => {
      const last = npub.at(-1) === 'q' ? 'p' : 'q';
      expect(await get(`${npub.slice(0, -1)}${last}`, GUID)).toMatchObject({ status: 400 });
      expect(connections).toHaveLength(0);
    });

    it('a guid that is not a UUID', async () => {
      expect(await get(npub, 'not-a-guid')).toMatchObject({ status: 400 });
    });

    it('a method other than GET', async () => {
      const result: Result = {};
      const res = {
        status(code: number) { result.status = code; return res; },
        json() { return res; }
      };
      await handler({ method: 'POST', query: { npub, guid: GUID } } as unknown as VercelRequest, res as unknown as VercelResponse);
      expect(result.status).toBe(405);
    });
  });
});
