import { createFeedXmlParser, fetchFeedFromUrl } from './xmlParser';

// What a feed says about itself: its GUID, title, art and medium, read from the
// feed at its own address. It is for a feed that Podcast Index does not have.

export interface FeedIdentity {
  /** The feed's <podcast:guid>, as written; '' when it has none. */
  feedGuid: string;
  title: string | null;
  image: string | null;
  /** The feed's <podcast:medium>, in lower case; '' when it has none. */
  medium: string;
}

export type FeedIdentityResult =
  | { ok: true; identity: FeedIdentity }
  /** `reason` is a clause that ends a sentence: "MSP could not read it: <reason>." */
  | { ok: false; reason: string };

/** A host that accepts the connection and never answers would hold the field for minutes. */
const READ_TIMEOUT_MS = 15_000;

// By the `code` of FeedFetchError. Its own message is written for the Import
// dialog ("You can also paste the XML content directly").
const REASONS: Record<string, string> = {
  'not-found': 'there is no file at that address (404)',
  'not-a-feed': 'that address is not an RSS feed',
  blocked: 'its host refused the request',
  'too-large': 'the feed is too large',
  'rate-limited': 'MSP read too many feeds in the last hour',
  'unsafe-address': 'that address is not public',
  'invalid-url': 'that is not a valid address',
  timeout: 'its host did not answer in time'
};
const DEFAULT_REASON = 'the feed did not load';

type XmlNode = Record<string, unknown>;

// Same reading rules as xmlParser's private getText/getAttr. A repeated element
// is an array; the first one counts.
const first = (node: unknown): unknown => (Array.isArray(node) ? node[0] : node);
function text(node: unknown): string {
  const value = first(node);
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object' && '#text' in value) return String((value as XmlNode)['#text']).trim();
  return '';
}

/** The identity in a feed's XML, or null when it is not an RSS feed. */
export function parseFeedIdentity(xml: string): FeedIdentity | null {
  let channel: XmlNode | undefined;
  try {
    channel = first(createFeedXmlParser().parse(xml)?.rss?.channel) as XmlNode | undefined;
  } catch {
    return null;
  }
  if (!channel || typeof channel !== 'object') return null;
  const itunesImage = first(channel['itunes:image']) as XmlNode | undefined;
  const image = text((first(channel.image) as XmlNode | undefined)?.url) || text(itunesImage?.['@_href']);
  return {
    feedGuid: text(channel['podcast:guid']),
    title: text(channel.title) || null,
    image: image || null,
    medium: text(channel['podcast:medium']).toLowerCase()
  };
}

/**
 * Read the feed at `feedUrl` and give what it says about itself. Never throws.
 * The download stops at the time limit, and when `signal` aborts.
 */
export async function readFeedIdentity(feedUrl: string, signal?: AbortSignal): Promise<FeedIdentityResult> {
  const download = new AbortController();
  const stop = () => download.abort();
  signal?.addEventListener('abort', stop, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject({ code: 'timeout' }), READ_TIMEOUT_MS);
    });
    const identity = parseFeedIdentity(await Promise.race([fetchFeedFromUrl(feedUrl, download.signal), timeout]));
    return identity ? { ok: true, identity } : { ok: false, reason: REASONS['not-a-feed'] };
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    return { ok: false, reason: (typeof code === 'string' && REASONS[code]) || DEFAULT_REASON };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    stop();
  }
}
