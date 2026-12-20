// File names that MSP proposes for a download.
//
// A name made from a title is always lower case: most web servers treat
// My_Album.xml and my_album.xml as two files, so a capital letter can break a feed
// address that someone types by hand.
//
// A feed imported from a file or a URL keeps that file's own name, capitals too
// (`sourceFileName` on the feed). Its owner uploads the download over the file on
// their server, and under another name it would land beside it while apps go on
// reading the old one.
import type { RemoteItem } from '../types/feed';
import { isMspHosted } from './publisherControl';

// Latin letters that Unicode normalization does not split into a letter + accent.
const PLAIN_LETTERS: Record<string, string> = {
  ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i'
};

interface FileNamePartOptions {
  /** Stands in for every run of other characters. With '_', dots and hyphens stay. */
  separator?: '-' | '_';
  maxLength?: number;
  /** Used when the text has no letter or digit that a file name can keep. */
  fallback?: string;
}

/** A title or name as one part of a file name: a-z, 0-9 and the separator. */
export function toFileNamePart(
  text: string | undefined,
  { separator = '-', maxLength = 50, fallback = 'feed' }: FileNamePartOptions = {}
): string {
  const part = (text ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[ßæœøłđðþı]/g, letter => PLAIN_LETTERS[letter])
    .replace(separator === '_' ? /[^a-z0-9.-]+/g : /[^a-z0-9]+/g, separator)
    .replace(/^[._-]+/, '')
    .slice(0, maxLength)
    .replace(/[._-]+$/, '');
  return part || fallback;
}

// Control characters, and the direction marks that can disguise an extension.
const UNSAFE_CHARACTERS = /[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

/**
 * A file name with no path and no unsafe character, or undefined when nothing
 * usable is left. One too long for a file system is dropped, not cut: a cut name
 * matches no file on the server. Takes any value, because it also reads the name
 * back from a stored draft.
 */
export function safeFileName(name: unknown): string | undefined {
  if (typeof name !== 'string') return undefined;
  const base = (name.replace(UNSAFE_CHARACTERS, '').split(/[\\/]/).pop() ?? '').trim();
  return /^\.*$/.test(base) || base.length > 255 ? undefined : base;
}

/**
 * The name to remember for an imported file. The number that a browser adds to a
 * second download goes, `feed (1).xml` or Firefox's `feed(1).xml`: the file on the
 * server has none. Two digits at most, so that `Live (1999).xml` stays.
 */
export function fileNameOfFile(name: string): string | undefined {
  return safeFileName(name)?.replace(/^(.+?)(?: ?\(\d{1,2}\))+(\.[^.]*)?$/, '$1$2');
}

/**
 * The name to remember for a feed imported from a URL, or undefined when the URL
 * names no feed file. An MSP address ends in the feed's id, and a Blossom address in
 * the hash of this one version, so neither is a name to upload under.
 */
export function fileNameOfUrl(url: string): string | undefined {
  if (isMspHosted(url)) return undefined;
  let name: string;
  try {
    name = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
  } catch {
    return undefined;
  }
  return /[^.]\.(?:xml|rss)$/i.test(name) && !/^[0-9a-f]{64}\./i.test(name) ? safeFileName(name) : undefined;
}

/**
 * The name for the feed on screen: the one it was imported under, else `title.xml`,
 * or `author_title.xml` for a publisher feed.
 */
export function feedFileName(title: string | undefined, author?: string, sourceFileName?: string): string {
  const imported = safeFileName(sourceFileName);
  if (imported) return imported;
  const authorPart = toFileNamePart(author, { separator: '_', maxLength: 100, fallback: '' });
  const titlePart = toFileNamePart(title, { separator: '_', maxLength: 100 });
  return `${authorPart && `${authorPart}_`}${titlePart}.xml`;
}

export interface CatalogFile {
  fileName: string;
  /** The name on the server, where the download had to take another one. */
  uploadAs?: string;
}

/**
 * The file names for the albums of a publisher catalog, in order. Each album is
 * uploaded over the file at its own address, so it takes that file's name. Albums
 * whose files share a name (`feed.xml` in two folders) get their title in front:
 * in one download folder the browser would only number them, and nothing would say
 * which album is which. Case does not tell two files apart on macOS or Windows.
 */
export function catalogFiles(items: Pick<RemoteItem, 'title' | 'feedGuid' | 'feedUrl'>[]): CatalogFile[] {
  const own = items.map(item => (item.feedUrl ? fileNameOfUrl(item.feedUrl) : undefined));
  // Counted once: an imported catalog can hold thousands of feeds.
  const owners = new Map<string | undefined, number>();
  for (const name of own) owners.set(name?.toLowerCase(), (owners.get(name?.toLowerCase()) ?? 0) + 1);
  const used = new Set<string>();
  const lastNumber = new Map<string, number>();
  return items.map((item, i) => {
    const serverName = own[i];
    const title = toFileNamePart(item.title || item.feedGuid);
    const shared = (owners.get(serverName?.toLowerCase()) ?? 0) > 1;
    const name = !serverName ? `${title}-with-publisher.xml` : shared ? `${title}-${serverName}` : serverName;
    let fileName = name;
    let n = lastNumber.get(name.toLowerCase()) ?? 1;
    while (used.has(fileName.toLowerCase())) fileName = `${++n}-${name}`;
    lastNumber.set(name.toLowerCase(), n);
    used.add(fileName.toLowerCase());
    return serverName && fileName !== serverName ? { fileName, uploadAs: serverName } : { fileName };
  });
}

/** Help text beside a download, for a feed that its owner hosts. */
export const REUPLOAD_NOTE =
  'Upload the new file over the old one, with the same name. A new name makes a second file, and apps keep reading the old one.';
