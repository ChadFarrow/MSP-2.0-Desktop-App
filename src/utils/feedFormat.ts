import { FEED_UPDATES, type FeedUpdate } from '../data/feedUpdates';
import type { Album, FeedType, PublisherFeed } from '../types/feed';

// The feed format version stamp and the "what changed since this feed" list.
// The entries live in src/data/feedUpdates.ts; docs/claude/feed-updates.md.

const GENERATOR_NAME = 'MSP 2.0 - Music Side Project Studio';

/** The newest feed format: the highest version in the list. */
export const FEED_FORMAT_VERSION = FEED_UPDATES.reduce((max, u) => Math.max(max, u.version), 0);

/** The <generator> text every feed MSP saves carries. */
export const MSP_GENERATOR = `${GENERATOR_NAME} (feed format ${FEED_FORMAT_VERSION})`;

/**
 * The feed format a <generator> value names: its number for a stamped MSP feed,
 * 0 for an MSP feed from before the stamp, null for a feed MSP did not make
 * (another tool's, or one with no <generator>). A null feed gets no notice.
 */
export function readFeedFormat(generator: unknown): number | null {
  // A damaged localStorage draft can hold anything here (storage.ts does not
  // clean this field), and a throw in the banner blanks the whole app.
  if (typeof generator !== 'string') return null;
  const text = generator.trim();
  // Every MSP generator so far starts with "MSP 2.0". The parser keeps the
  // feed's own text; an absent tag reads as "", so it is not mistaken for MSP.
  if (!text.startsWith('MSP 2.0')) return null;
  const match = /\(feed format (\d+)\)\s*$/.exec(text);
  return match ? Number(match[1]) : 0;
}

export interface PendingFeedUpdates {
  /** Entries that ask the artist to do something. The banner shows only when this is not empty. */
  action: FeedUpdate[];
  /** Changes the next save makes by itself; listed quietly under `action`. */
  auto: FeedUpdate[];
}

const NONE: PendingFeedUpdates = { action: [], auto: [] };

/**
 * What changed since the feed on screen was made, for the update banner.
 * `seenVersion` is the format the artist already dismissed for this feed.
 */
export function pendingFeedUpdates(
  feedType: FeedType,
  feed: Album | PublisherFeed | null | undefined,
  options: { seenVersion?: number; showBeta?: boolean } = {},
  updates: FeedUpdate[] = FEED_UPDATES,
): PendingFeedUpdates {
  if (!feed) return NONE;
  const feedFormat = readFeedFormat(feed.generator);
  if (feedFormat === null) return NONE;
  const since = Math.max(feedFormat, options.seenVersion ?? 0);

  const newer = updates.filter(u =>
    u.version > since
    && u.feedTypes.includes(feedType)
    && (u.applies ? u.applies(feed) : true));
  const action = newer.filter(u => u.kind === 'action' && (!u.beta || options.showBeta));
  if (action.length === 0) return NONE;
  return { action, auto: newer.filter(u => u.kind === 'auto') };
}

// --- Dismissed notices, per feed -------------------------------------------

const SEEN_KEY = 'msp2-feed-updates-seen';

/** The key a feed's dismissal is kept under: its podcast GUID, by mode. */
export function feedUpdatesKey(feedType: FeedType, feed: Album | PublisherFeed | null | undefined): string {
  return `${feedType}:${feed?.podcastGuid ?? ''}`;
}

function readSeen(): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, number>
      : {};
  } catch {
    return {};
  }
}

export const feedUpdatesSeenStorage = {
  /** The feed format the artist dismissed the notice at for this feed; 0 if never. */
  get(key: string): number {
    const value = readSeen()[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  },
  /** Remember that the artist has seen every change up to `version` for this feed. */
  set(key: string, version: number): void {
    try {
      localStorage.setItem(SEEN_KEY, JSON.stringify({ ...readSeen(), [key]: version }));
    } catch {
      // Storage full or blocked: the notice comes back next visit, nothing breaks.
    }
  },
};

// --- "Show me" ---------------------------------------------------------------

export const HIGHLIGHT_CLASS = 'feed-update-highlight';
const HIGHLIGHT_MS = 4000;

/**
 * Open the collapsed sections around the element with this id, scroll it into
 * view, focus its first field and highlight it for a few seconds. Returns false
 * when no element has the id (the mode on screen does not show it).
 */
export function revealFeedField(id: string): boolean {
  const target = document.getElementById(id);
  if (!target) return false;

  // Section.tsx collapses with a class on .section-content and toggles from a
  // click on its header, so open each collapsed one from the outside in. A
  // target that is a Section itself opens its own content too.
  const collapsed: HTMLElement[] = [];
  const own = target.classList.contains('section')
    ? target.querySelector(':scope > .section-content.collapsed')
    : null;
  if (own instanceof HTMLElement) collapsed.push(own);
  for (let el = target.parentElement; el; el = el.parentElement) {
    if (el.classList.contains('section-content') && el.classList.contains('collapsed')) collapsed.push(el);
  }
  for (const content of collapsed.reverse()) {
    const header = content.previousElementSibling;
    if (header instanceof HTMLElement && header.classList.contains('section-header')) header.click();
  }

  // Wait a frame so React has rendered the opened sections before scrolling.
  requestAnimationFrame(() => {
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    // Not the help "i" beside the field's name, and not the header of a Section:
    // both are buttons that stand before the field.
    const controls = 'input, select, textarea, button:not(.info-icon):not(.section-title)';
    const field = target.matches(controls) ? target : target.querySelector<HTMLElement>(controls);
    field?.focus({ preventScroll: true });
    target.classList.add(HIGHLIGHT_CLASS);
    window.setTimeout(() => target.classList.remove(HIGHLIGHT_CLASS), HIGHLIGHT_MS);
  });
  return true;
}
