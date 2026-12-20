/**
 * Local Feed Storage for Tauri Desktop
 * 
 * Stores feeds in the app's data directory:
 * - Windows: C:\Users\<user>\AppData\Roaming\com.podtards.msp-studio\data\feeds
 * - macOS: ~/Library/Application Support/com.podtards.msp-studio/feeds
 * - Linux: ~/.local/share/msp-studio/feeds
 */

import { invoke } from '@tauri-apps/api/core';
import { fileNameOfFile } from './downloadName';

/** The file in the local feeds folder that a feed is in, so that a save goes back to it. */
export interface LocalFileRef {
  /** The file name without `.xml`. */
  id: string;
  /** The <podcast:guid> in that file. Another one there means that it is another feed now. */
  guid: string | null;
}

// On the feed itself, so another feed can never inherit it. Added from here because
// types/feed.ts is the web repo's file: an edit there makes a sync conflict, and then
// the sync drops every upstream change to that file.
declare module '../types/feed' {
  interface Album { localFile?: LocalFileRef }
  interface PublisherFeed { localFile?: LocalFileRef }
}

export interface LocalFeed {
  id: string;
  title: string;
  feed_type: 'album' | 'video' | 'publisher';
  xml: string;
  created_at: number;
  updated_at: number;
  guid: string | null;
  /** The feed's file in the folder, or null for one in the app's old .json format. */
  file_name: string | null;
}

/** An opened or saved feed, with the name that its download is proposed under. */
export interface OpenedLocalFeed extends LocalFeed {
  localFile: LocalFileRef;
  sourceFileName: string | undefined;
}

// The file in the folder cannot always have the name of the file on the user's server:
// two albums can both be `feed.xml` there, and one can be `feed.rss`. Such a name is
// kept here, by id, so that the feed still has it after it is opened again. The guid
// tells when the user put another feed in the folder under that id.
const DOWNLOAD_NAMES_KEY = 'msp2-local-feed-names';
type DownloadNames = Record<string, { name: string; guid: string | null }>;

function loadDownloadNames(): DownloadNames {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(DOWNLOAD_NAMES_KEY) ?? '{}');
    return stored && typeof stored === 'object' ? (stored as DownloadNames) : {};
  } catch {
    return {};
  }
}

function setDownloadName(id: string, entry?: DownloadNames[string]): void {
  const { [id]: old, ...others } = loadDownloadNames();
  if (!old && !entry) return;
  try {
    localStorage.setItem(DOWNLOAD_NAMES_KEY, JSON.stringify(entry ? { ...others, [id]: entry } : others));
  } catch (e) {
    // The feed itself is saved. Its download is then named after the local file.
    console.error('Failed to remember the file name of a local feed:', e);
  }
}

function opened(feed: LocalFeed, sourceFileName: string | undefined): OpenedLocalFeed {
  return { ...feed, localFile: { id: feed.id, guid: feed.guid }, sourceFileName };
}

// A stored draft can hold anything, and the Rust side refuses a wrong type.
function validLocalFile(file: LocalFileRef | undefined): LocalFileRef | null {
  if (typeof file?.id !== 'string') return null;
  return { id: file.id, guid: typeof file.guid === 'string' ? file.guid : null };
}

export interface FeedSummary {
  id: string;
  title: string;
  feed_type: 'album' | 'video' | 'publisher';
  created_at: number;
  updated_at: number;
}

/**
 * Save a feed locally: into `localFile`, the file it is in already, or into a new one.
 * A new file takes the name the feed was imported under (`sourceFileName`) when no
 * other local feed has it, else one made from the title.
 */
export async function saveFeedLocal(feed: {
  title: string;
  feedType: 'album' | 'video' | 'publisher';
  xml: string;
  localFile?: LocalFileRef;
  sourceFileName?: string;
  /** The name that a download of this feed is proposed under now (feedFileName). It
   *  stays from here on. None for a feed with no title yet, which has no name to keep. */
  downloadName?: string;
}): Promise<OpenedLocalFeed> {
  const saved = await invoke<LocalFeed>('save_feed_local', {
    current: validLocalFile(feed.localFile),
    fileName: typeof feed.sourceFileName === 'string' ? feed.sourceFileName : null,
    title: feed.title,
    feedType: feed.feedType,
    xml: feed.xml,
  });
  const name = feed.downloadName;
  setDownloadName(saved.id, !name || name === saved.file_name ? undefined : { name, guid: saved.guid });
  return opened(saved, name);
}

/**
 * Load a feed by ID
 */
export async function loadFeedLocal(id: string): Promise<OpenedLocalFeed> {
  const feed = await invoke<LocalFeed>('load_feed_local', { id });
  const names = loadDownloadNames();
  const remembered = Object.hasOwn(names, id) ? names[id] : undefined;
  if (remembered && remembered.guid === feed.guid) return opened(feed, remembered.name);
  // `untitled.xml` was a feed with no title when it was saved first (title_stem in
  // main.rs), so its download is named after the title it has now.
  const named = feed.file_name && !/^untitled(_\d+)?\.xml$/i.test(feed.file_name);
  return opened(feed, named ? fileNameOfFile(feed.file_name!) : undefined);
}

/**
 * List all locally stored feeds (returns summaries, not full XML)
 */
export async function listFeedsLocal(): Promise<FeedSummary[]> {
  return await invoke<FeedSummary[]>('list_feeds_local');
}

/**
 * Delete a feed by ID
 */
export async function deleteFeedLocal(id: string): Promise<void> {
  await invoke('delete_feed_local', { id });
  setDownloadName(id);
}

/**
 * Get the path to the feeds directory
 */
export async function getFeedsDirectory(): Promise<string> {
  return await invoke<string>('get_feeds_directory');
}

/**
 * Check if running in Tauri (has local storage available)
 */
export function hasLocalStorage(): boolean {
  return '__TAURI__' in window || '__TAURI_INTERNALS__' in window;
}

/**
 * Helper to format timestamps for display
 */
export function formatFeedDate(timestamp: number): string {
  return new Date(timestamp * 1000).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
