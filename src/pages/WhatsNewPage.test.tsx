/**
 * The page is made from feedUpdates.ts and feedTags.ts. There is no DOM in these tests,
 * so they read the markup; the menu item, the way back and an unsaved feed in the editor
 * are proven in a browser.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import app from '../App.tsx?raw';
import vercel from '../../vercel.json?raw';
import { BETA_TAGS, FEED_TAGS, KEPT_TAGS, tagPage } from '../data/feedTags';
import { FEED_UPDATES } from '../data/feedUpdates';
import { MSP_GENERATOR } from '../utils/feedFormat';
import { WhatsNewPage } from './WhatsNewPage';

const html = renderToStaticMarkup(<WhatsNewPage />);
/** What a reader sees, without the markup. */
const text = html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');

describe("the What's New page", () => {
  it('shows each version, the newest first, and each later change', () => {
    const at = FEED_UPDATES.map(u => text.indexOf(`Version ${u.version}`));
    expect(at.every(i => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => b - a));
    for (const u of FEED_UPDATES) {
      expect(text).toContain(u.what);
      for (const l of u.later ?? []) expect(text).toContain(l.what);
    }
  });

  it('shows each supported tag with its name and what it is for', () => {
    for (const t of FEED_TAGS) {
      expect(text, t.tag).toContain(`<${t.tag}>`);
      expect(text, t.tag).toContain(t.label);
      expect(text, t.tag).toContain(t.what);
    }
    for (const t of KEPT_TAGS) expect(text, t.tag).toContain(`<${t.tag}>`);
  });

  it('says what the number in the generator tag is, and names no beta tag', () => {
    expect(text).toContain(MSP_GENERATOR);
    for (const tag of BETA_TAGS) expect(text).not.toContain(tag);
  });

  // The page can reach the editor tab (rel="opener" in the menu), so a page of another site
  // opens in its own tab and gets no handle on this one.
  it('links a tag to the page about it, by the name of the site', () => {
    const tags = [...FEED_TAGS, ...KEPT_TAGS].map(t => t.tag);
    for (const tag of tags) {
      const page = tagPage(tag);
      const link = page && `<a class="whats-new-link" href="${page.url}" target="_blank" rel="noopener noreferrer" aria-label="${page.site}: ${tag}">${page.site}</a>`;
      if (link) expect(html, tag).toContain(`<code>&lt;${tag}&gt;</code> ${link}`);
      else expect(html, tag).not.toContain(`<code>&lt;${tag}&gt;</code> <a`);
    }
    expect(html.match(/href="http/g)).toHaveLength(tags.filter(tagPage).length);
    expect(text).not.toContain('https://');
  });

  it('has one h1, a main part and a way back to the editor', () => {
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html.match(/<main/g)).toHaveLength(1);
    expect(html).toMatch(/<a href="\/"[^>]*>Back to the editor<\/a>/);
  });

  // Without the rewrite the live site answers 404. The page has its own tab, so that
  // the editor keeps a feed that is not saved; rel="opener" lets it close that tab.
  // The Desktop App syncs this file but keeps its own App.tsx, which has no such page.
  it.runIf(app.includes('/whats-new'))('has a route, a rewrite and an item in the menu', () => {
    expect(JSON.parse(vercel).rewrites).toContainEqual({ source: '/whats-new', destination: '/' });
    expect(app).toContain("window.location.pathname === '/whats-new'");
    const item = /<a\s[^>]*href="\/whats-new"[^>]*>/.exec(app.replace(/=>/g, ''))?.[0];
    expect(item).toContain('target="_blank"');
    expect(item).toContain('rel="opener"');
  });
});
