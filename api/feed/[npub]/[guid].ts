import type { VercelRequest, VercelResponse } from '@vercel/node';
import { WebSocket } from 'ws';
import { nip19, verifyEvent } from 'nostr-tools';
import type { Event as NostrEvent } from 'nostr-tools';
import { isValidFeedId } from '../../_utils/feedUtils.js';
import { USER_AGENT } from '../../_utils/userAgent.js';

// Default relays to query
const RELAYS = [
  'wss://relay.damus.io',
  'wss://relay.primal.net',
  'wss://nos.lol',
  'wss://relay.nostr.band'
];

// Kind 1063 for file metadata (NIP-94)
const FILE_METADATA_KIND = 1063;

// The largest relay message this endpoint reads. A pointer event is well under
// 1 KiB; ws would otherwise accept up to 100 MiB per message.
const MAX_RELAY_MESSAGE_BYTES = 1024 * 1024;

// The most messages read from one relay. The REQ asks for one event, so a relay
// sends about two (EVENT, EOSE); this bounds the signature checks per relay.
const MAX_RELAY_MESSAGES = 20;

/** The hex pubkey of an npub, or null when it is not a valid npub (checksum included). */
function npubToHex(npub: string): string | null {
  try {
    const decoded = nip19.decode(npub);
    return decoded.type === 'npub' ? decoded.data : null;
  } catch {
    return null;
  }
}

/**
 * True for the feed pointer this URL names: a kind-1063 event by `pubkey`, whose
 * first `d` tag is `dTag`, with a valid id and signature. A relay's answer is not
 * trusted to match the REQ filter, so every event it sends is checked here.
 * verifyEvent also checks the event's shape (string tags, numeric created_at).
 */
function isFeedPointerEvent(event: unknown, pubkey: string, dTag: string): event is NostrEvent {
  if (typeof event !== 'object' || event === null) return false;
  const e = event as Partial<NostrEvent>;
  return (
    e.kind === FILE_METADATA_KIND &&
    e.pubkey === pubkey &&
    Array.isArray(e.tags) &&
    e.tags.find((t) => Array.isArray(t) && t[0] === 'd')?.[1] === dTag &&
    verifyEvent(e as NostrEvent)
  );
}

// Query a single relay for the latest file metadata event
function queryRelay(
  relayUrl: string,
  pubkey: string,
  dTag: string,
  timeout = 5000
): Promise<NostrEvent | null> {
  return new Promise((resolve) => {
    const ws = new WebSocket(relayUrl, {
      maxPayload: MAX_RELAY_MESSAGE_BYTES,
      headers: { 'User-Agent': USER_AGENT }
    });
    const subId = Math.random().toString(36).substring(7);
    let latestEvent: NostrEvent | null = null;
    let resolved = false;
    let messages = 0;

    const finish = () => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timer);
      ws.close();
      resolve(latestEvent);
    };

    const timer = setTimeout(finish, timeout);

    ws.on('open', () => {
      const filter = {
        kinds: [FILE_METADATA_KIND],
        authors: [pubkey],
        '#d': [dTag],
        limit: 1
      };
      ws.send(JSON.stringify(['REQ', subId, filter]));
    });

    ws.on('message', (data: Buffer) => {
      if (resolved) return;
      if (++messages > MAX_RELAY_MESSAGES) return finish();
      try {
        const msg = JSON.parse(data.toString());
        if (msg[0] === 'EVENT' && msg[1] === subId) {
          const event: unknown = msg[2];
          if (
            isFeedPointerEvent(event, pubkey, dTag) &&
            (!latestEvent || event.created_at > latestEvent.created_at)
          ) {
            latestEvent = event;
          }
        } else if (msg[0] === 'EOSE' && msg[1] === subId) {
          finish();
        }
      } catch {
        // Ignore parse errors
      }
    });

    // A message over maxPayload ends here too; keep what already verified.
    ws.on('error', finish);
    ws.on('close', finish);
  });
}

// Query multiple relays and return the latest event
async function queryRelays(pubkey: string, dTag: string): Promise<NostrEvent | null> {
  const results = await Promise.allSettled(
    RELAYS.map(relay => queryRelay(relay, pubkey, dTag))
  );

  let latestEvent: NostrEvent | null = null;

  for (const result of results) {
    if (result.status === 'fulfilled' && result.value) {
      if (!latestEvent || result.value.created_at > latestEvent.created_at) {
        latestEvent = result.value;
      }
    }
  }

  return latestEvent;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Only allow GET requests
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // `guid` is reassigned below to strip a trailing .xml; `npub` never is.
  const { npub } = req.query;
  let { guid } = req.query;

  // Validate parameters
  if (typeof npub !== 'string' || typeof guid !== 'string') {
    return res.status(400).json({ error: 'Invalid parameters' });
  }

  // Strip .xml extension if present (support both /guid and /guid.xml)
  if (guid.endsWith('.xml')) {
    guid = guid.slice(0, -4);
  }

  // Validate npub format
  const pubkey = npub.startsWith('npub1') && npub.length === 63 ? npubToHex(npub) : null;
  if (!pubkey) {
    return res.status(400).json({ error: 'Invalid npub format' });
  }

  // Validate guid format (basic UUID check)
  if (!isValidFeedId(guid)) {
    return res.status(400).json({ error: 'Invalid guid format' });
  }

  try {
    // Query relays for the latest file metadata event of this npub and guid
    const event = await queryRelays(pubkey, guid);

    if (!event) {
      return res.status(404).json({ error: 'Feed not found' });
    }

    // Extract URL from tags
    const urlTag = event.tags.find(t => t[0] === 'url');
    if (!urlTag || !urlTag[1]) {
      return res.status(404).json({ error: 'No URL in event' });
    }

    // The event is signed by the npub in the path, so the URL is the one its
    // owner published; any https host passes. Redirect only to https: Blossom
    // servers serve https, and the web app can upload only to an https server.
    let target: URL;
    try {
      target = new URL(urlTag[1]);
    } catch {
      return res.status(502).json({ error: 'Feed pointer is not a valid URL' });
    }
    if (target.protocol !== 'https:') {
      return res.status(502).json({ error: 'Feed pointer must be an https URL' });
    }

    // No caching - always fetch latest from Nostr
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

    // Redirect to the Blossom URL
    return res.redirect(302, target.toString());
  } catch (error) {
    console.error('Error resolving feed pointer:', error);
    return res.status(500).json({ error: 'Failed to resolve feed' });
  }
}
