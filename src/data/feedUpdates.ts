// The versions of the feeds MSP makes, one entry per version, oldest first.
//
// Every feed MSP saves names the newest entry's `version` in its <generator>
// tag ("... (feed format 2)"). When an artist opens a feed that an older MSP
// made, the editor shows the entries with a higher version than that feed's —
// so a returning artist hears what is new, and a new artist hears nothing.
// docs/claude/feed-updates.md has the rules; the short form:
//
// - The number goes up only for a NEW TAG that the main version can write in a
//   feed. A new part of a tag that is there already, a new default, a changed value
//   or layout and a new feature of the site get no number: a change to the feed is a
//   dated line in `later` of the newest entry.
// - Add an entry at the END, with `version` one higher than the last one.
//   Never change or reuse the version of an entry that has shipped.
// - Tags that go live in one merge share one entry, and so one number: name each
//   of them in `inFeed`.
// - kind 'auto': MSP fills in the new tag by itself; the next save writes it. It
//   never shows the banner by itself, only a quiet line under the 'action' entries
//   when a banner shows anyway.
// - kind 'action': the artist fills in the new tag. The banner lists it with a
//   button that opens, scrolls to and highlights the element whose id is `target`.
//   Give that element the id in its component; feedFormat.test.ts fails while no
//   component has it.
// - `applies` (optional) hides an entry for a feed that already has what it
//   asks for, so an artist who filled it in stops seeing it.
// - A beta feature gets no entry. When it moves into the main version, its new tag
//   gets one.
// - `inFeed` and `later` are not for the banner. They are for the lists that people
//   read: the What's New page, docs/feed-versions.md and public/llms.txt (feedTags.ts).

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
  /** What the version does to the feed, for artists, one sentence or two a line. Tags in angle brackets. */
  inFeed: string[];
  /** Changes after this version that got no number of their own, oldest first. Add new ones at the end. */
  later?: { date: string; what: string }[];
  /** 'action' only: the id of the element the button shows. */
  target?: string;
  /** 'action' only: the button text; "Show me" when left out. */
  actionLabel?: string;
  /** False when this feed already has what the entry asks for. */
  applies?: (feed: Album | PublisherFeed) => boolean;
  /** 'action' only: show it only while Beta Features are on. */
  beta?: boolean;
}

/** `2026-12-20` as people read it: 20 December 2026. */
export const dayText = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export const FEED_UPDATES: FeedUpdate[] = [
  {
    version: 1,
    date: '2026-12-18',
    kind: 'auto',
    feedTypes: ['album', 'video', 'publisher'],
    title: 'Feed format number',
    what: 'MSP writes its feed format number in the <generator> tag, so it can tell you what is new the next time you open the feed.',
    inFeed: ['<generator> now says which version of the feed this is.'],
  },
  {
    version: 2,
    date: '2026-12-20',
    kind: 'action',
    feedTypes: ['album', 'video', 'publisher'],
    title: 'Location',
    what: 'You can add where you are based or where you made this music, so listeners can find music from near them.',
    inFeed: ['New tag <podcast:location>: where you are based or where you made the music, and a place the music is about. It can hold the point on the map and the country.'],
    later: [
      { date: '2026-12-20', what: 'A new song gets the date of the day you add it, in <pubDate>. The track number in <podcast:episode> sets the order of an album, not the date.' },
      { date: '2026-12-20', what: 'A song keeps its number in <podcast:episode> when you remove another song.' },
      { date: '2026-12-20', what: 'A song keeps the payment details of its own payees in <podcast:value>, when only those differ from the album.' },
      { date: '2026-12-20', what: 'A payee that comes from a Nostr Music album keeps their Lightning address in <podcast:value>.' },
      { date: '2026-12-20', what: 'A feed from another tool with extra tags stays readable in strict apps: <rss> names the source of each kind of tag.' },
      { date: '2026-12-28', what: 'The payment that <podcast:value> suggests to a listener is 1 sat, the lowest amount, not about 3,333 sats. A feed that still suggests the old amount gets 1 sat the next time MSP saves it.' },
      { date: '2027-01-02', what: 'The share for MSP in <podcast:value> goes to chadf@musicsideproject.com. The old address at GetAlby stopped; a feed that still has it gets the new one, with the same share, the next time MSP saves it.' },
    ],
    target: 'field-location',
    actionLabel: 'Add a location',
    applies: feed => !(feed.locations?.length),
  },
];
