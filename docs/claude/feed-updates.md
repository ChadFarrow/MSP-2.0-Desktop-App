# Feed updates: the format stamp and the "what is new" banner

Read this before you change how MSP writes a feed, or ship a feature that a returning artist should hear about.

## What it does

- Every feed MSP saves names its feed format in `<generator>`: `MSP 2.0 - Music Side Project Studio (feed format N)`. `N` is the highest `version` in `src/data/feedUpdates.ts` (`FEED_FORMAT_VERSION`, `MSP_GENERATOR` in `src/utils/feedFormat.ts`). New feeds start at the current format (`createEmpty*`).
- When the feed on screen is older, `FeedUpdatesBanner` (under the header, beside `BetaBanner`, in `App.tsx`) lists the `action` entries with a higher version, each with a "Show me" button. `auto` entries never show the banner by themselves; when a banner shows anyway, one quiet line names them. "Got it" stores the current format for that feed (`localStorage` `msp2-feed-updates-seen`, keyed `<feedType>:<podcastGuid>`), so the banner returns only when a newer entry ships.
- `readFeedFormat()` decides which feeds get it: a `<generator>` that starts with `MSP 2.0` is MSP's; with no `(feed format N)` it is format 0 (made before the stamp, 2026-12-10), so it sees every entry. Any other generator, or none, is another tool's and sees nothing (Chad, 2026-12-10: a feed from another tool is a new MSP artist).
- `readFeedFormat()` takes `unknown` and reads a `generator` that is not text as "not MSP": `storage.ts` does not clean that field in a stored draft, and a throw in the banner blanks the whole app (no error boundary). Pin: `feedFormat.test.ts`.
- Where the feed comes from does not matter: an import (URL, file, paste, hosted, Nostr), a template, or the localStorage draft of a returning artist. All of them keep the feed's own `generator` in state. A draft started blank before the stamp has the old unstamped text, so its artist counts as returning.

## The two kinds of entry (Chad, 2026-12-10)

- **`auto`**: MSP now lays the feed out differently and needs nothing from the artist. The generator does it on the next save. Add an entry only so the format number moves; it never shows a banner by itself.
- **`action`**: MSP can take new info, or has a new feature. The banner says "you can do this now", and the button opens, scrolls to, focuses and highlights the element with the entry's `target` id (`revealFeedField()`; it opens a collapsed `Section` around or at the target).

## Adding an entry

1. Append to `FEED_UPDATES` with `version` = last + 1 and today's `date`. Never edit the version of an entry that has shipped, and never reuse one: feeds out there carry it.
2. For `action`: set `target` to an element id. Every editor `Section` has one (`section-info`, `section-artwork`, `section-credits`, `section-value`, `section-funding`, `section-publisher-feed`, `section-tracks`; publisher mode: `section-publisher-info`, `section-publisher-artwork`, `section-publisher-funding`, `section-publisher-value`, `section-catalog-feeds`). For a single field, add `id="..."` to it. `feedFormat.test.ts` fails when no component renders the id.
3. Add `applies(feed)` when a feed can already have what the entry asks for, so an artist who filled it in stops seeing it.
4. A beta feature gets `beta: true`: it shows only while Beta Features are on, as its field does.
5. Write `title` and `what` for the artist, not for developers: what they can do now, in one sentence.

## Desktop App

`App.tsx` and `Editor.tsx` are deep forks, so the banner and the editor section ids do not reach the app through the sync; a port PR on the fork adds them. The stamp itself (`xmlGenerator.ts`, `feedFormat.ts`, `src/data/feedUpdates.ts`) syncs, so the app writes the same format number.
