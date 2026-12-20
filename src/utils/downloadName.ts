// File names that MSP proposes for a download.
//
// Always lower case: most web servers treat My_Album.xml and my_album.xml as two
// files, so a capital letter can break a feed address that someone types by hand.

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

/** The name for the feed on screen: `title.xml`, or `author_title.xml` for a publisher feed. */
export function feedFileName(title: string | undefined, author?: string): string {
  const authorPart = toFileNamePart(author, { separator: '_', maxLength: 100, fallback: '' });
  const titlePart = toFileNamePart(title, { separator: '_', maxLength: 100 });
  return `${authorPart && `${authorPart}_`}${titlePart}.xml`;
}
