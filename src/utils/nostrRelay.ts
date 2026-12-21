// Nostr relay connection and publishing utilities
import { matchFilter, type Filter } from 'nostr-tools/filter';
import { verifyEvent, type Event as SignedEvent } from 'nostr-tools/pure';
import type { NostrEvent } from '../types/nostr';

// Default relays to use
export const DEFAULT_RELAYS = [
  'wss://relay.damus.io',
  'wss://relay.primal.net',
  'wss://nos.lol',
  // 'wss://relay.ditto.pub' // Disabled — WebSocket unreachable in-browser (HTTP up, WSS fails)
];

// Relays for Nostr Music publishing (kinds 36787/34139) and their NIP-09 deletions.
// drops.basspistol.org is a public relay that only accepts music kinds, so it
// lives here rather than in DEFAULT_RELAYS (which carries kind 0/30054/1063/etc).
export const MUSIC_RELAYS = [
  ...DEFAULT_RELAYS,
  'wss://drops.basspistol.org',
];

/**
 * Connect to a relay with timeout (single attempt)
 */
function connectRelayOnce(url: string, timeout = 5000): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error(`Connection to ${url} timed out`));
    }, timeout);

    ws.onopen = () => {
      clearTimeout(timer);
      resolve(ws);
    };

    ws.onerror = () => {
      clearTimeout(timer);
      reject(new Error(`Failed to connect to ${url}`));
    };
  });
}

/**
 * Connect to a relay with timeout and retries
 */
export async function connectRelay(url: string, timeout = 8000, maxRetries = 5): Promise<WebSocket> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await connectRelayOnce(url, timeout);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Unknown error');
      // Wait before retrying (exponential backoff: 1s, 2s, 4s, 8s)
      if (attempt < maxRetries - 1) {
        await new Promise(resolve => setTimeout(resolve, 1000 * Math.pow(2, attempt)));
      }
    }
  }

  throw lastError || new Error(`Failed to connect to ${url} after ${maxRetries} attempts`);
}

/**
 * Send an event and wait for the relay's answer to it: ["OK", <event id>, <accepted>,
 * <message>] (NIP-01). Anything else on the socket (a NOTICE, an AUTH challenge, an
 * answer about another event) is not an answer. Resolves when the relay has the
 * event, rejects when it refuses or stays silent.
 */
export function sendEvent(ws: WebSocket, event: NostrEvent, timeout = 10000): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      ws.removeEventListener('message', handler);
      settle();
    };
    const timer = setTimeout(() => finish(() => reject(new Error('The relay did not confirm the event'))), timeout);

    const handler = (message: MessageEvent) => {
      let data: unknown;
      try {
        data = JSON.parse(message.data);
      } catch {
        return;
      }
      if (!Array.isArray(data) || data[0] !== 'OK' || data[1] !== event.id) return;
      const reason = typeof data[3] === 'string' ? data[3] : '';
      // Some relays say false for an event they already hold
      if (data[2] === true || reason.startsWith('duplicate:')) finish(() => resolve(data as unknown[]));
      else finish(() => reject(new Error(reason || 'The relay refused the event')));
    };

    ws.addEventListener('message', handler);
    ws.send(JSON.stringify(['EVENT', event]));
  });
}

// A relay is not trusted to answer what was asked. Keep an event only when it fits the
// filter (author, kind, d tag) and its id and signature are its author's.
function isRequestedEvent(filter: Filter, event: unknown): event is NostrEvent {
  try {
    return matchFilter(filter, event as SignedEvent) && verifyEvent(event as SignedEvent);
  } catch {
    return false;
  }
}

/**
 * Ask a relay for the stored events of one filter. Resolves with the valid ones at the
 * end of the list (EOSE), or with what came before the timeout.
 */
export function requestEvents(ws: WebSocket, filter: Filter, timeout = 10000): Promise<NostrEvent[]> {
  return new Promise((resolve) => {
    const subscriptionId = Math.random().toString(36).substring(7);
    const events: NostrEvent[] = [];
    const finish = () => {
      clearTimeout(timer);
      ws.removeEventListener('message', handler);
      resolve(events);
    };
    const timer = setTimeout(finish, timeout);

    const handler = (message: MessageEvent) => {
      try {
        const data = JSON.parse(message.data);
        if (data[1] !== subscriptionId) return;
        if (data[0] === 'EVENT' && isRequestedEvent(filter, data[2])) events.push(data[2]);
        else if (data[0] === 'EOSE') finish();
      } catch {
        // Ignore parse errors
      }
    };

    ws.addEventListener('message', handler);
    ws.send(JSON.stringify(['REQ', subscriptionId, filter]));
  });
}

/**
 * Result of publishing to a single relay
 */
export interface RelayPublishResult {
  relay: string;
  success: boolean;
  response?: unknown[];
  error?: string;
}

/**
 * Publish an event to multiple relays
 * Returns results from all relay attempts
 */
export async function publishEventToRelays(
  signedEvent: NostrEvent,
  relays = DEFAULT_RELAYS
): Promise<{ successCount: number; results: RelayPublishResult[] }> {
  const results = await Promise.allSettled(
    relays.map(async (relayUrl) => {
      const ws = await connectRelay(relayUrl);
      try {
        const response = await sendEvent(ws, signedEvent);
        return { relay: relayUrl, success: true, response } as RelayPublishResult;
      } finally {
        ws.close();
      }
    })
  );

  const publishResults: RelayPublishResult[] = results.map((result, index) => {
    if (result.status === 'fulfilled') {
      return result.value;
    }
    return {
      relay: relays[index],
      success: false,
      error: result.reason?.message || 'Unknown error'
    };
  });

  const successCount = publishResults.filter(r => r.success).length;

  return { successCount, results: publishResults };
}

/**
 * Query events from multiple relays
 * Returns deduplicated events by event ID
 */
export async function queryEventsFromRelays(
  filter: Filter,
  relays = DEFAULT_RELAYS,
  connectionTimeout = 5000,
  queryTimeout = 10000
): Promise<NostrEvent[]> {
  const allEvents: NostrEvent[] = [];

  const results = await Promise.allSettled(
    relays.map(async (relayUrl) => {
      const ws = await connectRelay(relayUrl, connectionTimeout);
      try {
        return await requestEvents(ws, filter, queryTimeout);
      } finally {
        ws.close();
      }
    })
  );

  // Collect all events from successful relays
  for (const result of results) {
    if (result.status === 'fulfilled') {
      allEvents.push(...result.value);
    }
  }

  // Deduplicate by event ID
  const uniqueEvents = new Map<string, NostrEvent>();
  for (const event of allEvents) {
    if (event.id && !uniqueEvents.has(event.id)) {
      uniqueEvents.set(event.id, event);
    }
  }

  return Array.from(uniqueEvents.values());
}
