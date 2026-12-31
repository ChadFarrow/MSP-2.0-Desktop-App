import { isUuidGuid } from './feedChecks';
import { readFeedIdentity } from './feedIdentity';
import { LOOKUP_FAILED, lookupPublisherFeed, PUBLISHER_NOT_FOUND } from './publisherLookup';
import type { PublisherFeedMatch } from './publisherLookup';

// Beta: a publisher feed that Podcast Index does not have. Podcast Index is
// asked first; then MSP reads the GUID from the feed itself; the last way is a
// GUID that the person types.

export type PublisherFind =
  | { status: 'loading' }
  /** `medium` is only known when MSP read the feed itself. */
  | { status: 'found'; source: 'index' | 'feed'; feed: PublisherFeedMatch; medium?: string }
  /** Podcast Index does not have the feed, and it gave no GUID. `reason` ends a sentence. */
  | { status: 'missing'; reason: string }
  /** Podcast Index gave no answer, so nothing is known about the feed. */
  | { status: 'error'; error: string };

/**
 * True when Podcast Index answered that it does not have the feed. An exact URL
 * lookup answers 400 with Podcast Index's own sentence ("Feed url not found.");
 * a search gives an empty list, which lookupPublisherFeed names.
 */
export function isNotInIndex(error: string): boolean {
  return error === PUBLISHER_NOT_FOUND || /^feed url not found/i.test(error);
}

/** Find the GUID of the publisher feed at `feedUrl`. Never throws. */
export async function findPublisherFeed(feedUrl: string, signal?: AbortSignal): Promise<PublisherFind> {
  const indexed = await lookupPublisherFeed(feedUrl, signal);
  if (indexed.ok) return { status: 'found', source: 'index', feed: indexed.feed };
  // An aborted lookup also ends here: the feed is not read for a dropped URL.
  if (signal?.aborted || !isNotInIndex(indexed.error)) {
    return { status: 'error', error: indexed.error === LOOKUP_FAILED ? 'Podcast Index did not answer' : indexed.error };
  }

  const read = await readFeedIdentity(feedUrl, signal);
  if (!read.ok) return { status: 'missing', reason: read.reason };
  const { feedGuid, title, image, medium } = read.identity;
  if (!feedGuid) return { status: 'missing', reason: 'the feed does not state one' };
  if (!isUuidGuid(feedGuid)) return { status: 'missing', reason: 'the one in the feed does not have the right form' };
  return { status: 'found', source: 'feed', feed: { feedGuid, title, image }, medium };
}
