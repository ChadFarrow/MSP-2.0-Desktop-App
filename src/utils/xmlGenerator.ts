// MSP 2.0 - XML Generator for Demu RSS Feeds
import type { Album, Track, Person, ValueBlock, ValueRecipient, Funding, PublisherFeed, RemoteItem, PublisherReference, BaseChannelData, PodcastImage, PodcastLocation, AlternateEnclosure } from '../types/feed';
import { DEFAULT_SUGGESTED_AMOUNT, DEFAULT_TRANSCRIPT_TYPE, LEGACY_SUGGESTED_AMOUNT } from '../types/feed';
import { formatRFC822Date } from './dateUtils';
import { publisherParties } from './publisherParties';
import { MSP_GENERATOR } from './feedFormat';
import { locationList } from './location';

// Characters XML 1.0 forbids even when escaped: C0 controls other than tab,
// LF and CR, U+FFFE/U+FFFF, and lone surrogates. One of them makes the whole
// feed unreadable (expat: "not well-formed (invalid token)"), so drop them.
// A loop, not a lookbehind regex, so older iOS Safari can parse this file.
export const stripXmlForbidden = (str: string): string => {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += str[i] + str[i + 1];
        i++;
      }
      continue;
    }
    if (c >= 0xdc00 && c <= 0xdfff) continue;
    if ((c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || c === 0xfffe || c === 0xffff) continue;
    out += str[i];
  }
  return out;
};

// Escape XML special characters
const escapeXml = (str: string): string => {
  if (!str) return '';
  return stripXmlForbidden(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
};

// Generate indent
const indent = (level: number): string => '    '.repeat(level);

// Common namespace declarations for RSS extensions
const NAMESPACE_URIS: Record<string, string> = {
  'content': 'http://purl.org/rss/1.0/modules/content/',
  'dc': 'http://purl.org/dc/elements/1.1/',
  'atom': 'http://www.w3.org/2005/Atom',
  'media': 'http://search.yahoo.com/mrss/',
  'sy': 'http://purl.org/rss/1.0/modules/syndication/',
  'slash': 'http://purl.org/rss/1.0/modules/slash/',
  'rawvoice': 'http://www.rawvoice.com/rawvoiceRssModule/',
  'googleplay': 'http://www.google.com/schemas/play-podcasts/1.0',
  'spotify': 'http://www.spotify.com/ns/rss',
  'psc': 'http://podlove.org/simple-chapters',
  'wfw': 'http://wellformedweb.org/CommentAPI/',
  'cc': 'http://creativecommons.org/ns#'
};

// The prefixes a feed's passthrough uses, and the xmlns declarations it carries itself
interface UsedNamespaces {
  prefixes: Set<string>;
  declared: Record<string, string>;
}

// podcast and itunes are always declared; xml and xmlns must never be.
const NEVER_DECLARED = new Set(['podcast', 'itunes', 'xml', 'xmlns']);

const addPrefixOf = (name: string, prefixes: Set<string>): void => {
  const colonIndex = name.indexOf(':');
  if (colonIndex <= 0) return;
  const prefix = name.slice(0, colonIndex);
  if (!NEVER_DECLARED.has(prefix)) prefixes.add(prefix);
};

// Collect namespace prefixes from unknown elements recursively
const collectNamespacePrefixes = (obj: unknown, used: UsedNamespaces): void => {
  if (!obj || typeof obj !== 'object') return;

  if (Array.isArray(obj)) {
    for (const item of obj) {
      collectNamespacePrefixes(item, used);
    }
    return;
  }

  for (const [key, value] of Object.entries(obj)) {
    // "content:encoded" is an element, "@_rdf:about" an attribute
    const name = key.startsWith('@_') ? key.slice(2) : key;
    if (key.startsWith('@_xmlns:')) used.declared[name.slice('xmlns:'.length)] ??= String(value);
    else addPrefixOf(name, used.prefixes);
    collectNamespacePrefixes(value, used);
  }
};

// Collect all namespaces needed for unknown elements in an album
const collectAlbumNamespaces = (album: Album): UsedNamespaces => {
  const used: UsedNamespaces = { prefixes: new Set(), declared: {} };

  collectNamespacePrefixes(album.unknownChannelElements, used);
  collectNamespacePrefixes(album.value?.unknownElements, used);

  for (const track of album.tracks) {
    collectNamespacePrefixes(track.unknownItemElements, used);
    collectNamespacePrefixes(track.value?.unknownElements, used);
    for (const enclosure of track.alternateEnclosures ?? []) {
      collectNamespacePrefixes(enclosure.unknownElements, used);
      for (const { unknownAttributes } of [enclosure, ...enclosure.sources]) {
        Object.keys(unknownAttributes ?? {}).forEach(name => addPrefixOf(name, used.prefixes));
      }
    }
  }

  return used;
};

// Generate xmlns declarations for the prefixes used. One left undeclared makes a
// namespace-aware reader refuse the whole feed, so every prefix gets a declaration:
// the source feed's own URI first, then the common one. The last resort is for a
// draft stored before MSP kept the URIs, or a source that never declared the prefix.
const generateNamespaceDeclarations = (
  { prefixes, declared }: UsedNamespaces,
  source: Record<string, string> | undefined
): string => {
  // A Map, so a prefix such as "constructor" cannot reach Object.prototype
  const uris = new Map(Object.entries({ ...NAMESPACE_URIS, ...declared, ...source }));
  return [...prefixes]
    .map(prefix => `xmlns:${prefix}="${escapeXml(uris.get(prefix) || `https://musicsideproject.com/ns/unknown/${prefix}`)}"`)
    .join(' ');
};

// Convert parsed XML object back to XML string (for unknown/unsupported elements)
const generateUnknownXml = (elements: Record<string, unknown>, level: number): string => {
  const lines: string[] = [];

  for (const [tagName, value] of Object.entries(elements)) {
    if (value === null || value === undefined) continue;

    if (Array.isArray(value)) {
      // Multiple elements with same tag name
      for (const item of value) {
        lines.push(generateSingleElementXml(tagName, item, level));
      }
    } else {
      lines.push(generateSingleElementXml(tagName, value, level));
    }
  }

  return lines.join('\n');
};

// Generate XML for a single element (handles attributes, text content, and nested elements)
const generateSingleElementXml = (tagName: string, value: unknown, level: number): string => {
  if (value === null || value === undefined) return '';

  // Simple text value
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return `${indent(level)}<${tagName}>${escapeXml(String(value))}</${tagName}>`;
  }

  // Object with potential attributes and nested content
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const attrs: string[] = [];
    const children: string[] = [];
    let textContent = '';

    for (const [key, val] of Object.entries(obj)) {
      if (key.startsWith('@_')) {
        // Attribute
        const attrName = key.slice(2);
        attrs.push(`${attrName}="${escapeXml(String(val))}"`);
      } else if (key === '#text') {
        // Text content
        textContent = String(val);
      } else if (val !== null && val !== undefined) {
        // Nested element
        if (Array.isArray(val)) {
          for (const item of val) {
            children.push(generateSingleElementXml(key, item, level + 1));
          }
        } else {
          children.push(generateSingleElementXml(key, val, level + 1));
        }
      }
    }

    const attrStr = attrs.length > 0 ? ' ' + attrs.join(' ') : '';

    if (children.length === 0 && !textContent) {
      // Self-closing tag
      return `${indent(level)}<${tagName}${attrStr} />`;
    } else if (children.length === 0) {
      // Tag with text content only
      return `${indent(level)}<${tagName}${attrStr}>${escapeXml(textContent)}</${tagName}>`;
    } else {
      // Tag with nested elements
      const lines: string[] = [];
      lines.push(`${indent(level)}<${tagName}${attrStr}>`);
      if (textContent) {
        lines.push(`${indent(level + 1)}${escapeXml(textContent)}`);
      }
      lines.push(...children);
      lines.push(`${indent(level)}</${tagName}>`);
      return lines.join('\n');
    }
  }

  return '';
};

/**
 * True when an imported feed's own <atom:link rel="self"> is already sitting in
 * the passthrough. parseSelfLink deliberately leaves atom:link out of
 * KNOWN_CHANNEL_KEYS so the element round-trips through unknownChannelElements,
 * which means generating a second one from sourceUrl would emit it twice — the
 * same "modelled AND passed through" mistake that duplicated publisher refs.
 * Other rels (hub, next, alternate) are ignored: only rel="self" collides.
 */
const hasSelfLinkPassthrough = (elements?: Record<string, unknown>): boolean => {
  const raw = elements?.['atom:link'];
  if (!raw) return false;
  const links = Array.isArray(raw) ? raw : [raw];
  return links.some(
    link =>
      typeof link === 'object' &&
      link !== null &&
      (link as Record<string, unknown>)['@_rel'] === 'self'
  );
};

// Generate person XML - outputs one <podcast:person> tag per role
const generatePersonXml = (person: Person, level: number): string => {
  // Generate one tag per role (per Podcasting 2.0 spec). An empty group or role
  // is an attribute the imported tag did not have: write none, and apps read
  // the spec default (cast / host), as they did from the source feed.
  return person.roles.map(role => {
    const attrs: string[] = [];
    if (person.href) attrs.push(`href="${escapeXml(person.href)}"`);
    if (person.img) attrs.push(`img="${escapeXml(person.img)}"`);
    if (person.npub) attrs.push(`npub="${escapeXml(person.npub)}"`);
    if (role.group) attrs.push(`group="${escapeXml(role.group)}"`);
    if (role.role) attrs.push(`role="${escapeXml(role.role)}"`);
    const attrText = attrs.map(attr => ` ${attr}`).join('');
    return `${indent(level)}<podcast:person${attrText}>${escapeXml(person.name)}</podcast:person>`;
  }).join('\n');
};

// Generate value recipient XML
const generateRecipientXml = (recipient: ValueRecipient, level: number): string => {
  const attrs = [
    `name="${escapeXml(recipient.name)}"`,
    `address="${escapeXml(recipient.address)}"`,
    `split="${recipient.split}"`,
    `type="${recipient.type}"`
  ];
  if (recipient.customKey) attrs.push(`customKey="${escapeXml(recipient.customKey)}"`);
  if (recipient.customValue) attrs.push(`customValue="${escapeXml(recipient.customValue)}"`);
  if (recipient.fee) attrs.push('fee="true"');

  return `${indent(level)}<podcast:valueRecipient ${attrs.join(' ')} />`;
};

// Generate value block XML
const generateValueXml = (value: ValueBlock, level: number): string => {
  if (!value.recipients.length) return '';

  // Determine method based on recipient types
  // If any recipient uses lnaddress, method should be lnaddress
  const hasLnAddress = value.recipients.some(r => r.type === 'lnaddress');
  const method = hasLnAddress ? 'lnaddress' : 'keysend';

  const lines: string[] = [];
  const attrs = [
    `type="${value.type}"`,
    `method="${method}"`
  ];
  // MSP's own old default becomes the new one, also for a draft stored before the change.
  const suggested = value.suggested === LEGACY_SUGGESTED_AMOUNT ? DEFAULT_SUGGESTED_AMOUNT : value.suggested;
  if (suggested) attrs.push(`suggested="${escapeXml(suggested)}"`);

  lines.push(`${indent(level)}<podcast:value ${attrs.join(' ')}>`);
  value.recipients.forEach(r => lines.push(generateRecipientXml(r, level + 1)));
  // Carried-through children such as <podcast:valueTimeSplit>, kept from import.
  if (value.unknownElements) {
    const unknownXml = generateUnknownXml(value.unknownElements, level + 1);
    if (unknownXml) lines.push(unknownXml);
  }
  lines.push(`${indent(level)}</podcast:value>`);

  return lines.join('\n');
};

// Generate funding XML
const generateFundingXml = (funding: Funding, level: number): string => {
  if (!funding.url) return '';
  return `${indent(level)}<podcast:funding url="${escapeXml(funding.url)}">${escapeXml(funding.text)}</podcast:funding>`;
};

// Generate remote item XML (for publisher feeds and podroll)
const generateRemoteItemXml = (item: RemoteItem, level: number): string => {
  const attrs: string[] = [];
  if (item.feedGuid) attrs.push(`feedGuid="${escapeXml(item.feedGuid)}"`);
  if (item.feedUrl) attrs.push(`feedUrl="${escapeXml(item.feedUrl)}"`);
  if (item.itemGuid) attrs.push(`itemGuid="${escapeXml(item.itemGuid)}"`);
  // Written only when known. A missing medium used to be written as "music",
  // so a musicL playlist (or an imported row that stated none) was listed as an
  // album, and an index then counted a playlist curator as a musician (#181).
  if (item.medium) attrs.push(`medium="${escapeXml(item.medium)}"`);
  // title is an ATTRIBUTE per spec — "a hint to apps so that they can display
  // the title without having to do a remote lookup" — and the element is
  // self-closing. MSP used to write the title as element text, which no
  // conforming reader looks at, so the hint never reached anyone and every app
  // did the remote lookup anyway.
  if (item.title) attrs.push(`title="${escapeXml(item.title)}"`);
  // feedImg is NOT in the spec. It is kept because MSP's own publisher editor
  // renders these thumbnails from it (CatalogFeedsSection, DownloadCatalogSection)
  // and dropping it would blank them on the next import. Unknown attributes are
  // ignored by conforming parsers, so it costs other readers nothing.
  if (item.image) attrs.push(`feedImg="${escapeXml(item.image)}"`);
  // The publisher's role (utils/publisherRole.ts). Written only when stated.
  if (item.rel?.trim()) attrs.push(`rel="${escapeXml(item.rel.trim())}"`);

  return `${indent(level)}<podcast:remoteItem ${attrs.join(' ')} />`;
};

// Generate publisher reference XML (for albums that reference their publisher).
// One remoteItem per party, primary first (utils/publisherParties.ts); one party
// gives the spec's single-item form, unchanged.
const generatePublisherXml = (parties: PublisherReference[], level: number): string => {
  if (parties.length === 0) return '';

  const items = parties.map(publisher => {
    const attrs: string[] = [`medium="publisher"`];
    if (publisher.feedGuid) attrs.push(`feedGuid="${escapeXml(publisher.feedGuid)}"`);
    if (publisher.feedUrl) attrs.push(`feedUrl="${escapeXml(publisher.feedUrl)}"`);
    // The same role as the publisher feed states for this album (utils/publisherRole.ts).
    if (publisher.rel?.trim()) attrs.push(`rel="${escapeXml(publisher.rel.trim())}"`);
    return `${indent(level + 1)}<podcast:remoteItem ${attrs.join(' ')} />`;
  });

  return [
    `${indent(level)}<podcast:publisher>`,
    ...items,
    `${indent(level)}</podcast:publisher>`,
  ].join('\n');
};

// Attributes kept from an imported version or source that MSP has no field for.
const unknownAttributesXml = (attributes: Record<string, string> | undefined): string[] =>
  Object.entries(attributes ?? {}).map(([name, value]) => `${name}="${escapeXml(value)}"`);

// Generate alternate enclosure XML (podcast:alternateEnclosure). `op3Guid` is
// the feed's GUID when OP3 is on, null when it is off.
const generateAlternateEnclosureXml = (enclosure: AlternateEnclosure, level: number, op3Guid: string | null): string => {
  // The first source is the version's URL, the one field the editor shows. With
  // it blank the version is left out (the Feed check says so) rather than
  // written from a mirror the user can't see.
  const [first, ...mirrors] = enclosure.sources || [];
  if (!first?.uri?.trim()) {
    return '';
  }
  const sources = [first, ...mirrors.filter(source => source.uri?.trim())];

  const lines: string[] = [];

  // Build attributes - type is required
  const attrs: string[] = [`type="${escapeXml(enclosure.type)}"`];
  if (enclosure.length) attrs.push(`length="${escapeXml(enclosure.length)}"`);
  if (enclosure.bitrate) attrs.push(`bitrate="${escapeXml(enclosure.bitrate)}"`);
  if (enclosure.height) attrs.push(`height="${escapeXml(enclosure.height)}"`);
  if (enclosure.lang) attrs.push(`lang="${escapeXml(enclosure.lang)}"`);
  if (enclosure.title) attrs.push(`title="${escapeXml(enclosure.title)}"`);
  if (enclosure.rel) attrs.push(`rel="${escapeXml(enclosure.rel)}"`);
  if (enclosure.codecs) attrs.push(`codecs="${escapeXml(enclosure.codecs)}"`);
  if (enclosure.default) attrs.push('default="true"');
  attrs.push(...unknownAttributesXml(enclosure.unknownAttributes));

  lines.push(`${indent(level)}<podcast:alternateEnclosure ${attrs.join(' ')}>`);

  // Add sources
  for (const source of sources) {
    const uri = source.uri.trim();
    // OP3 only redirects web URLs; an ipfs:// or magnet: source stays as it is.
    const written = op3Guid !== null && /^https?:\/\//i.test(uri) ? applyOp3Prefix(uri, op3Guid) : uri;
    const sourceAttrs: string[] = [`uri="${escapeXml(written)}"`];
    if (source.contentType) sourceAttrs.push(`contentType="${escapeXml(source.contentType)}"`);
    sourceAttrs.push(...unknownAttributesXml(source.unknownAttributes));
    lines.push(`${indent(level + 1)}<podcast:source ${sourceAttrs.join(' ')} />`);
  }

  // Carried-through children such as <podcast:integrity>, kept from import.
  if (enclosure.unknownElements) {
    const unknownXml = generateUnknownXml(enclosure.unknownElements, level + 1);
    if (unknownXml) lines.push(unknownXml);
  }

  lines.push(`${indent(level)}</podcast:alternateEnclosure>`);

  return lines.join('\n');
};

// Generate common channel elements shared between Album and PublisherFeed
const generateCommonChannelElements = (data: BaseChannelData, medium: string, level: number): string[] => {
  const lines: string[] = [];

  // Title
  lines.push(`${indent(level)}<title>${escapeXml(data.title)}</title>`);

  // Author
  lines.push(`${indent(level)}<itunes:author>${escapeXml(data.author)}</itunes:author>`);

  // Description
  lines.push(`${indent(level)}<description>`);
  lines.push(`${indent(level + 1)}${escapeXml(data.description)}`);
  lines.push(`${indent(level)}</description>`);

  // Link
  if (data.link) {
    lines.push(`${indent(level)}<link>${escapeXml(data.link)}</link>`);
  }

  // Language
  lines.push(`${indent(level)}<language>${escapeXml(data.language)}</language>`);

  // Generator: always MSP's own, with the feed format number (feedFormat.ts), so a
  // later MSP can tell which changes this feed predates. Never the parsed value.
  lines.push(`${indent(level)}<generator>${escapeXml(MSP_GENERATOR)}</generator>`);

  // Dates
  lines.push(`${indent(level)}<pubDate>${formatRFC822Date(data.pubDate)}</pubDate>`);
  lines.push(`${indent(level)}<lastBuildDate>${formatRFC822Date(data.lastBuildDate)}</lastBuildDate>`);

  // Locked. The owner attribute is optional in the spec; requiring it dropped an
  // imported <podcast:locked>yes</podcast:locked> that named no owner.
  if (data.locked) {
    const ownerAttr = data.lockedOwner ? ` owner="${escapeXml(data.lockedOwner)}"` : '';
    lines.push(`${indent(level)}<podcast:locked${ownerAttr}>yes</podcast:locked>`);
  }

  // GUID
  if (data.podcastGuid) {
    lines.push(`${indent(level)}<podcast:guid>${escapeXml(data.podcastGuid)}</podcast:guid>`);
  }

  // Artist Npub (only for Album feeds)
  const artistNpub = (data as Partial<Album>).artistNpub;
  if (artistNpub) {
    lines.push(`${indent(level)}<podcast:txt purpose="npub">${escapeXml(artistNpub)}</podcast:txt>`);
  }

  // Categories (default to Music for music feeds)
  // Subcategories nest inside their parent, written on its first occurrence only.
  const categories = data.categories.length > 0 ? data.categories : ['Music'];
  const nestedWritten = new Set<string>();
  categories.forEach(cat => {
    // hasOwn: a category named "constructor" must not read Object's own property.
    const subs = !nestedWritten.has(cat) && data.subcategories && Object.hasOwn(data.subcategories, cat)
      ? data.subcategories[cat]
      : [];
    if (subs.length === 0) {
      lines.push(`${indent(level)}<itunes:category text="${escapeXml(cat)}" />`);
      return;
    }
    nestedWritten.add(cat);
    lines.push(`${indent(level)}<itunes:category text="${escapeXml(cat)}">`);
    subs.forEach(sub => lines.push(`${indent(level + 1)}<itunes:category text="${escapeXml(sub)}" />`));
    lines.push(`${indent(level)}</itunes:category>`);
  });

  // Keywords
  if (data.keywords) {
    lines.push(`${indent(level)}<itunes:keywords>${escapeXml(data.keywords)}</itunes:keywords>`);
  }

  // Contact
  if (data.managingEditor) {
    lines.push(`${indent(level)}<managingEditor>${escapeXml(data.managingEditor)}</managingEditor>`);
  }
  if (data.webMaster) {
    lines.push(`${indent(level)}<webMaster>${escapeXml(data.webMaster)}</webMaster>`);
  }

  // Image
  if (data.imageUrl) {
    lines.push(`${indent(level)}<image>`);
    lines.push(`${indent(level + 1)}<url>${escapeXml(data.imageUrl)}</url>`);
    lines.push(`${indent(level + 1)}<title>${escapeXml(data.imageTitle || data.title)}</title>`);
    // RSS 2.0 makes <link> REQUIRED inside <image> (url + title + link), and
    // emitting it only when imageLink was filled in made every feed MSP produced
    // fail validation with "Missing image element: link" — an error, not a
    // warning. The channel link is the correct fallback: the spec's own note is
    // that image url/title/link mirror the channel's.
    const imageLink = data.imageLink || data.link;
    if (imageLink) {
      lines.push(`${indent(level + 1)}<link>${escapeXml(imageLink)}</link>`);
    }
    if (data.imageDescription) {
      lines.push(`${indent(level + 1)}<description>${escapeXml(data.imageDescription)}</description>`);
    }
    lines.push(`${indent(level)}</image>`);
  }

  // iTunes image
  if (data.imageUrl) {
    lines.push(`${indent(level)}<itunes:image href="${escapeXml(data.imageUrl)}" />`);
  }

  // Podcasting 2.0 additional images
  (data.podcastImages || []).forEach(img => {
    const tag = generatePodcastImageXml(img);
    if (tag) lines.push(`${indent(level)}${tag}`);
  });

  // Locations — a tag without a place name is left out (the spec says the
  // node value cannot be blank; the Feed check reports it).
  locationList(data.locations).forEach(loc => {
    const tag = generateLocationXml(loc);
    if (tag) lines.push(`${indent(level)}${tag}`);
  });

  // Medium
  lines.push(`${indent(level)}<podcast:medium>${escapeXml(medium)}</podcast:medium>`);

  // Explicit
  lines.push(`${indent(level)}<itunes:explicit>${data.explicit ? 'true' : 'false'}</itunes:explicit>`);

  // Block tags (utils/listing.ts) — written only when set. Blocks that name one
  // service are written back verbatim, after the plain one.
  if (data.itunesBlock) {
    lines.push(`${indent(level)}<itunes:block>Yes</itunes:block>`);
  }
  if (data.podcastBlock) {
    lines.push(`${indent(level)}<podcast:block>yes</podcast:block>`);
  }
  (data.serviceBlocks || []).forEach(block => {
    lines.push(`${indent(level)}<podcast:block id="${escapeXml(block.id)}">${escapeXml(block.value)}</podcast:block>`);
  });

  // Owner
  if (data.ownerName || data.ownerEmail) {
    lines.push(`${indent(level)}<itunes:owner>`);
    if (data.ownerName) {
      lines.push(`${indent(level + 1)}<itunes:name>${escapeXml(data.ownerName)}</itunes:name>`);
    }
    if (data.ownerEmail) {
      lines.push(`${indent(level + 1)}<itunes:email>${escapeXml(data.ownerEmail)}</itunes:email>`);
    }
    lines.push(`${indent(level)}</itunes:owner>`);
  }

  // Persons
  data.persons.forEach(p => lines.push(generatePersonXml(p, level)));

  // Value block
  if (data.value.recipients.length > 0) {
    lines.push(generateValueXml(data.value, level));
  }

  // Funding
  (data.funding || []).forEach(f => {
    const fundingXml = generateFundingXml(f, level);
    if (fundingXml) lines.push(fundingXml);
  });

  return lines;
};

// Apply OP3 analytics prefix to a URL
// See https://op3.dev/setup for details
const applyOp3Prefix = (url: string, podcastGuid?: string): string => {
  if (!url) return url;
  // Don't double-prefix URLs that already have OP3
  if (/^https:\/\/op3\.dev\/e/i.test(url)) return url;
  const pgParam = podcastGuid ? `,pg=${podcastGuid}` : '';
  // For HTTPS URLs, strip the protocol (in any letter case); for HTTP, keep it
  const urlWithoutProtocol = /^https:\/\//i.test(url) ? url.slice(8) : url;
  return `https://op3.dev/e${pgParam}/${urlWithoutProtocol}`;
};

// Generate a single <podcast:image> element (without indentation). Returns null when href is empty.
const generateLocationXml = (loc: PodcastLocation): string | null => {
  const text = loc.text.trim();
  if (!text) return null;
  const attrs = (['rel', 'geo', 'osm', 'country'] as const)
    .map(attr => [attr, typeof loc[attr] === 'string' ? loc[attr]!.trim() : ''] as const)
    .filter(([, value]) => value)
    .map(([attr, value]) => ` ${attr}="${escapeXml(value)}"`)
    .join('');
  return `<podcast:location${attrs}>${escapeXml(text)}</podcast:location>`;
};

const generatePodcastImageXml = (image: PodcastImage): string | null => {
  if (!image.href) return null;
  const attrs = [`href="${escapeXml(image.href)}"`];
  if (image.purpose) attrs.push(`purpose="${escapeXml(image.purpose)}"`);
  if (image.alt) attrs.push(`alt="${escapeXml(image.alt)}"`);
  if (image.aspectRatio) attrs.push(`aspect-ratio="${escapeXml(image.aspectRatio)}"`);
  if (image.width) attrs.push(`width="${image.width}"`);
  if (image.height) attrs.push(`height="${image.height}"`);
  if (image.type) attrs.push(`type="${escapeXml(image.type)}"`);
  return `<podcast:image ${attrs.join(' ')} />`;
};

// <podcast:pinned> is a proposal, not part of the namespace yet
// (podcast-namespace discussion #570). The tag may be replaced by an item-level
// <podcast:sortOrder> (#747) — this is the one place that writes it, so a spec
// change lands here.
// `itemGuid` names a track of this feed, as <podcast:remoteItem itemGuid> names
// an item and as TrueFans writes the pin. MSP wrote the proposal's first
// spelling, `guid`, until 2026-12; the parser reads both. `feedGuid` names a
// catalog feed of a publisher feed, which has no episodes to pin: that is MSP's
// extension, named like <podcast:remoteItem feedGuid> so no reader takes it for
// an episode guid.
export const generatePinnedXml = (attribute: 'itemGuid' | 'feedGuid', value: string): string =>
  `<podcast:pinned ${attribute}="${escapeXml(value)}" />`;

// Generate track/item XML
const generateTrackXml = (track: Track, album: Album, level: number): string => {
  const lines: string[] = [];

  lines.push(`${indent(level)}<item>`);
  lines.push(`${indent(level + 1)}<title>${escapeXml(track.title)}</title>`);

  if (track.description) {
    lines.push(`${indent(level + 1)}<description>${escapeXml(track.description)}</description>`);
  }

  lines.push(`${indent(level + 1)}<pubDate>${formatRFC822Date(track.pubDate)}</pubDate>`);
  lines.push(`${indent(level + 1)}<guid isPermaLink="false">${escapeXml(track.guid)}</guid>`);

  if (track.transcriptUrl) {
    lines.push(`${indent(level + 1)}<podcast:transcript url="${escapeXml(track.transcriptUrl)}" type="${escapeXml(track.transcriptType || DEFAULT_TRANSCRIPT_TYPE)}" />`);
  }

  // Track artwork (falls back to album)
  const artUrl = track.trackArtUrl || album.imageUrl;
  if (artUrl) {
    lines.push(`${indent(level + 1)}<itunes:image href="${escapeXml(artUrl)}" />`);
  }
  // Podcasting 2.0 additional images
  (track.podcastImages || []).forEach(img => {
    const tag = generatePodcastImageXml(img);
    if (tag) lines.push(`${indent(level + 1)}${tag}`);
  });

  // Enclosure (audio file)
  const fileLength = track.enclosureLength || '0';
  const enclosureUrl = album.op3 ? applyOp3Prefix(track.enclosureUrl, album.podcastGuid) : track.enclosureUrl;
  lines.push(`${indent(level + 1)}<enclosure url="${escapeXml(enclosureUrl)}" length="${escapeXml(String(fileLength))}" type="${escapeXml(track.enclosureType)}"/>`);

  // Alternate versions (e.g. a lossless copy of the track)
  if (track.alternateEnclosures && track.alternateEnclosures.length > 0) {
    for (const altEnc of track.alternateEnclosures) {
      const altEncXml = generateAlternateEnclosureXml(altEnc, level + 1, album.op3 ? album.podcastGuid : null);
      if (altEncXml) lines.push(altEncXml);
    }
  }

  // Duration
  lines.push(`${indent(level + 1)}<itunes:duration>${escapeXml(track.duration)}</itunes:duration>`);

  // Season (always 1)
  lines.push(`${indent(level + 1)}<podcast:season>1</podcast:season>`);

  // Episode number (use track.episode if set, otherwise trackNumber)
  lines.push(`${indent(level + 1)}<podcast:episode>${track.episode ?? track.trackNumber}</podcast:episode>`);

  // Explicit
  lines.push(`${indent(level + 1)}<itunes:explicit>${track.explicit ? 'true' : 'false'}</itunes:explicit>`);

  // Persons (only output at item level when overriding album persons)
  if (track.overridePersons) {
    track.persons.forEach(p => lines.push(generatePersonXml(p, level + 1)));
  }

  // Value block (override or inherit from album)
  const value = track.overrideValue && track.value ? track.value : album.value;
  if (value.recipients.length > 0) {
    lines.push(generateValueXml(value, level + 1));
  }

  // Unknown/unsupported item elements (preserved from import)
  if (track.unknownItemElements) {
    const unknownXml = generateUnknownXml(track.unknownItemElements, level + 1);
    if (unknownXml) lines.push(unknownXml);
  }

  lines.push(`${indent(level)}</item>`);

  return lines.join('\n');
};

// Main function to generate complete RSS feed
export const generateRssFeed = (album: Album): string => {
  const lines: string[] = [];

  // XML declaration
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');

  // Collect additional namespaces needed for unknown elements
  const additionalNsDecl = generateNamespaceDeclarations(collectAlbumNamespaces(album), album.namespaces);

  // RSS root with namespaces
  const baseNs = 'xmlns:podcast="https://podcastindex.org/namespace/1.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"';
  const rssAttrs = additionalNsDecl ? `${baseNs} ${additionalNsDecl}` : baseNs;
  lines.push(`<rss ${rssAttrs} version="2.0">`);

  // Channel
  lines.push(`${indent(1)}<channel>`);

  // Common channel elements
  lines.push(...generateCommonChannelElements(album, album.medium, 2));

  // Publisher references (if this album belongs to a publisher)
  const publisherXml = generatePublisherXml(publisherParties(album), 2);
  if (publisherXml) lines.push(publisherXml);

  // Recommended tracks, in track order
  album.tracks
    .filter(track => track.pinned && track.guid)
    .forEach(track => lines.push(`${indent(2)}${generatePinnedXml('itemGuid', track.guid)}`));

  // Unknown/unsupported channel elements (preserved from import)
  if (album.unknownChannelElements) {
    const unknownXml = generateUnknownXml(album.unknownChannelElements, 2);
    if (unknownXml) lines.push(unknownXml);
  }

  // Tracks
  album.tracks.forEach(track => lines.push(generateTrackXml(track, album, 2)));

  // Close channel and rss
  lines.push(`${indent(1)}</channel>`);
  lines.push('</rss>');

  return lines.join('\n');
};

// Main function to generate complete Publisher RSS feed
export const generatePublisherRssFeed = (publisher: PublisherFeed): string => {
  const lines: string[] = [];

  // XML declaration
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');

  // Collect additional namespaces needed for unknown elements
  const used: UsedNamespaces = { prefixes: new Set(), declared: {} };
  collectNamespacePrefixes(publisher.unknownChannelElements, used);
  collectNamespacePrefixes(publisher.value?.unknownElements, used);

  // <atom:link rel="self"> — the URL the feed claims to live at. Feeds MSP
  // generated never had one, which the W3C validator flags and which costs MSP
  // itself: parseSelfLink is one of the three sources for the Publisher Feed URL
  // that auto-fills the Download Catalog field, so a self-hosted feed re-imported
  // from a file had nothing to fall back on. Only emitted from a sourceUrl we
  // actually know — never guessed — and never when the passthrough already
  // carries one.
  const selfLink =
    publisher.sourceUrl && !hasSelfLinkPassthrough(publisher.unknownChannelElements)
      ? publisher.sourceUrl
      : undefined;
  // Must be declared before generateNamespaceDeclarations runs, or the element
  // is emitted against an undeclared prefix and the XML is malformed.
  if (selfLink) used.prefixes.add('atom');

  const additionalNsDecl = generateNamespaceDeclarations(used, publisher.namespaces);

  // RSS root with namespaces
  const baseNs = 'xmlns:podcast="https://podcastindex.org/namespace/1.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"';
  const rssAttrs = additionalNsDecl ? `${baseNs} ${additionalNsDecl}` : baseNs;
  lines.push(`<rss ${rssAttrs} version="2.0">`);

  // Channel
  lines.push(`${indent(1)}<channel>`);

  if (selfLink) {
    lines.push(
      `${indent(2)}<atom:link href="${escapeXml(selfLink)}" rel="self" type="application/rss+xml" />`
    );
  }

  // Common channel elements (medium is always "publisher" for publisher feeds)
  lines.push(...generateCommonChannelElements(publisher, 'publisher', 2));

  // Remote items - the feeds this publisher owns
  // A row with no feedGuid is skipped: the spec requires feedGuid, and a
  // bare <podcast:remoteItem medium="music" /> names nothing (#181). The Save
  // gate (getSaveBlockers) refuses such a row first; this is the backstop for
  // Download and the other paths that build XML without it.
  publisher.remoteItems
    .filter(item => item.feedGuid && item.feedGuid.trim())
    .forEach(item => {
      lines.push(generateRemoteItemXml(item, 2));
    });

  // Recommended albums, in catalog order
  publisher.remoteItems
    .filter(item => item.pinned && item.feedGuid)
    .forEach(item => lines.push(`${indent(2)}${generatePinnedXml('feedGuid', item.feedGuid)}`));

  // Unknown/unsupported channel elements (preserved from import)
  if (publisher.unknownChannelElements) {
    const unknownXml = generateUnknownXml(publisher.unknownChannelElements, 2);
    if (unknownXml) lines.push(unknownXml);
  }

  // Close channel and rss
  lines.push(`${indent(1)}</channel>`);
  lines.push('</rss>');

  return lines.join('\n');
};

// Download XML as file
export const downloadXml = (xml: string, filename: string = 'feed.xml'): void => {
  const blob = new Blob([xml], { type: 'application/xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

// Copy XML to clipboard
export const copyToClipboard = async (xml: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(xml);
    return true;
  } catch (err) {
    console.error('Failed to copy to clipboard:', err);
    return false;
  }
};
