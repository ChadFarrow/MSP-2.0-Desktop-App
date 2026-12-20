// What changed in the feeds MSP makes, one entry per change, oldest first.
//
// Every feed MSP saves names the newest entry's `version` in its <generator>
// tag ("... (feed format 3)"). When an artist opens a feed that an older MSP
// made, the editor shows the entries with a higher version than that feed's —
// so a returning artist hears what is new, and a new artist hears nothing.
// docs/claude/feed-updates.md has the rules; the short form:
//
// - Add an entry at the END, with `version` one higher than the last one.
//   Never change or reuse the version of an entry that has shipped.
// - kind 'auto': MSP now writes the feed differently and needs nothing from the
//   artist; the next save applies it. It never shows the banner by itself, only
//   a quiet line under the 'action' entries when a banner shows anyway.
// - kind 'action': MSP can now take new info, or has a new feature to use. The
//   banner lists it with a button that opens, scrolls to and highlights the
//   element whose id is `target`. Give that element the id in its component;
//   feedUpdates.test.ts fails while no component has it.
// - `applies` (optional) hides an entry for a feed that already has what it
//   asks for, so an artist who filled it in stops seeing it.
// - `beta: true` shows an 'action' entry only while Beta Features are on, as a
//   beta field is hidden otherwise.

import type { Album, FeedType, PublisherFeed } from '../types/feed';

export interface FeedUpdate {
  /** The feed format this change starts. Unique, ascending, never reused. */
  version: number;
  /** The day the change shipped, YYYY-MM-DD. For people reading this file. */
  date: string;
  kind: 'auto' | 'action';
  /** The feed modes it concerns. */
  feedTypes: FeedType[];
  /** A short name for the change, such as "Publisher roles". */
  title: string;
  /** 'action': what the artist can do now. 'auto': what MSP now does for them. */
  what: string;
  /** 'action' only: the id of the element the button shows. */
  target?: string;
  /** 'action' only: the button text; "Show me" when left out. */
  actionLabel?: string;
  /** False when this feed already has what the entry asks for. */
  applies?: (feed: Album | PublisherFeed) => boolean;
  /** 'action' only: show it only while Beta Features are on. */
  beta?: boolean;
}

export const FEED_UPDATES: FeedUpdate[] = [
  {
    version: 1,
    date: '2026-12-10',
    kind: 'auto',
    feedTypes: ['album', 'video', 'publisher'],
    title: 'Feed format number',
    what: 'MSP writes its feed format number in the <generator> tag, so it can tell you what is new the next time you open the feed.',
  },
  {
    version: 2,
    date: '2026-12-20',
    kind: 'action',
    feedTypes: ['album', 'video', 'publisher'],
    title: 'Location',
    what: 'You can add where you are based or where you made this music, so listeners can find music from near them.',
    target: 'field-location',
    actionLabel: 'Add a location',
    applies: feed => !(feed.locations?.length),
  },
];
