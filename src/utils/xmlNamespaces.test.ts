import { describe, it, expect } from 'vitest';
import { parseRssFeed, parsePublisherRssFeed } from './xmlParser';
import { generateRssFeed, generatePublisherRssFeed } from './xmlGenerator';

describe('namespace declarations of a saved feed', () => {
  const PODCAST = 'xmlns:podcast="https://podcastindex.org/namespace/1.0"';
  const rootTag = (xml: string) => xml.slice(xml.indexOf('<rss'), xml.indexOf('>', xml.indexOf('<rss')) + 1);
  const album = (ns: string, channel: string, item = '') => `<?xml version="1.0" encoding="UTF-8"?>
<rss ${PODCAST} ${ns} version="2.0"><channel>
  <title>NS</title><podcast:medium>music</podcast:medium>${channel}
  <item><title>Track 1</title><guid isPermaLink="false">t1</guid>
    <enclosure url="https://example.com/t1.mp3" length="1" type="audio/mpeg"/>${item}</item>
</channel></rss>`;
  const savedRoot = (xml: string) => rootTag(generateRssFeed(parseRssFeed(xml)));

  it("declares a prefix MSP does not know with the source feed's URI", () => {
    const xml = album('xmlns:fireside="http://fireside.fm/modules/rss/fireside"', '<fireside:hostname>web01</fireside:hostname>');
    expect(savedRoot(xml)).toContain('xmlns:fireside="http://fireside.fm/modules/rss/fireside"');
  });

  it("prefers the source feed's URI over the common one", () => {
    const xml = album('xmlns:media="https://example.com/other-media?a=1&amp;b=2"', '<media:thumbnail url="https://example.com/a.png"/>');
    expect(savedRoot(xml)).toContain('xmlns:media="https://example.com/other-media?a=1&amp;b=2"');
  });

  it('declares a prefix that only an attribute uses', () => {
    const xml = album('xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"', '<rating rdf:about="x">5</rating>');
    expect(savedRoot(xml)).toContain('xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"');
  });

  it('declares a prefix on an attribute of an alternate version and its source', () => {
    const xml = album('xmlns:a="https://example.com/a" xmlns:b="https://example.com/b"', '',
      '<podcast:alternateEnclosure type="audio/flac" a:x="1"><podcast:source uri="https://example.com/t1.flac" b:y="2"/></podcast:alternateEnclosure>');
    const root = savedRoot(xml);
    expect(root).toContain('xmlns:a="https://example.com/a"');
    expect(root).toContain('xmlns:b="https://example.com/b"');
  });

  it('finds a declaration made on the channel or on the element itself', () => {
    const onChannel = album('', '<x:one>1</x:one>').replace('<channel>', '<channel xmlns:x="https://example.com/x">');
    expect(savedRoot(onChannel)).toContain('xmlns:x="https://example.com/x"');
    const onElement = album('', '<x:one xmlns:x="https://example.com/x">1</x:one>');
    expect(savedRoot(onElement)).toContain('xmlns:x="https://example.com/x"');
  });

  // A draft from before MSP kept the URIs has the elements and no namespaces.
  it('still declares a prefix whose URI is not stored', () => {
    const draft = parseRssFeed(album('xmlns:fireside="http://fireside.fm/x" xmlns:constructor="http://c.example"',
      '<fireside:a>1</fireside:a><media:b>2</media:b><constructor:c>3</constructor:c>'));
    delete draft.namespaces;
    const root = rootTag(generateRssFeed(draft));
    expect(root).toMatch(/xmlns:fireside="https:[^"]+"/);
    expect(root).toMatch(/xmlns:constructor="https:[^"]+"/);
    expect(root).toContain('xmlns:media="http://search.yahoo.com/mrss/"');
  });

  it('writes no declaration for a prefix nothing uses, and podcast and itunes once', () => {
    const root = savedRoot(album('xmlns:unused="https://example.com/u" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"', '<x xml:lang="en">1</x>'));
    expect(root).not.toContain('unused');
    expect(root).not.toContain('xmlns:xml');
    expect(root.match(/xmlns:itunes=/g)).toHaveLength(1);
    expect(root.match(/xmlns:podcast=/g)).toHaveLength(1);
  });

  it('covers the value block of a publisher feed', () => {
    const xml = `<rss ${PODCAST} xmlns:media="http://search.yahoo.com/mrss/" xmlns:foo="https://example.com/foo" version="2.0"><channel>
      <title>Label</title><podcast:medium>publisher</podcast:medium><foo:bar>1</foo:bar>
      <podcast:value type="lightning" method="lnaddress">
        <podcast:valueRecipient name="L" address="l@example.com" split="100" type="lnaddress"/><media:credit>x</media:credit>
      </podcast:value></channel></rss>`;
    const root = rootTag(generatePublisherRssFeed(parsePublisherRssFeed(xml)));
    expect(root).toContain('xmlns:media="http://search.yahoo.com/mrss/"');
    expect(root).toContain('xmlns:foo="https://example.com/foo"');
  });
});
