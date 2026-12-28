/**
 * public/llms.txt tells AI assistants which routes, Nostr kinds and relays MSP uses.
 * This test fails when one of them no longer exists in the code, so a removed or
 * renamed route, kind or relay forces an update of llms.txt in the same PR.
 *
 * Files are loaded with import.meta.glob `?raw` (see feedCorpus.roundTrip.test.ts):
 * tsconfig.app.json has no node types. The glob keys are paths from the repo root.
 */
import { describe, expect, it } from 'vitest';
import llmsTxt from '../public/llms.txt?raw';
import vercel from '../vercel.json?raw';

const SOURCE: Record<string, string> = import.meta.glob(
  ['/src/**/*.{ts,tsx}', '/api/**/*.ts', '!**/*.test.ts', '!**/*.test.tsx'],
  { query: '?raw', import: 'default', eager: true }
);
const API_FILES = Object.keys(SOURCE).filter((p) => p.startsWith('/api/'));
const PUBLIC_FILES = Object.keys(import.meta.glob('/public/**/*'));
const ALL_SOURCE = Object.values(SOURCE).join('\n');

/** The pages of the app beside the editor, e.g. `/whats-new`: vercel.json sends them to index.html. */
const APP_PAGES: string[] = JSON.parse(vercel).rewrites.map((r: { source: string }) => r.source);

const SITE = 'https://musicsideproject.com';

/** Every path on the live site that llms.txt names, e.g. `/api/hosted/<feedId>.xml`. */
function sitePaths(): string[] {
  const re = new RegExp(`${SITE.replace(/\./g, '\\.')}(/[^\\s)\`'"]*)?`, 'g');
  const paths = new Set<string>();
  for (const m of llmsTxt.matchAll(re)) paths.add((m[1] ?? '/').replace(/[.,]$/, ''));
  return [...paths];
}

/** The api file a route maps to: `/api/feed/<npub>/<guid>.xml` → `/api/feed/[npub]/[guid].ts`. */
function apiFileFor(path: string): string {
  const segments = path.split('/').filter(Boolean).map((s) => {
    const param = /^<([A-Za-z]+)>(\.xml)?$/.exec(s);
    return param ? `[${param[1]}]` : s;
  });
  return `/${segments.join('/')}.ts`;
}

describe('public/llms.txt', () => {
  it('names at least the hosted feed route', () => {
    expect(sitePaths()).toContain('/api/hosted/<feedId>.xml');
  });

  it('names only routes and files that exist', () => {
    for (const path of sitePaths()) {
      if (path === '/' || APP_PAGES.includes(path)) continue; // the app itself (index.html)
      if (path.startsWith('/api/')) {
        expect(API_FILES, `llms.txt names ${path}`).toContain(apiFileFor(path));
      } else {
        expect(PUBLIC_FILES, `llms.txt names ${path}`).toContain(`/public${path}`);
      }
    }
  });

  it('names only relays the code uses', () => {
    const relays = [...new Set(llmsTxt.match(/wss:\/\/[a-z0-9.-]+/g) ?? [])];
    expect(relays.length).toBeGreaterThan(0);
    for (const relay of relays) {
      expect(ALL_SOURCE.includes(`'${relay}'`), `llms.txt names ${relay}`).toBe(true);
    }
  });

  it('names only Nostr kinds the code uses', () => {
    const kinds = new Set<string>();
    for (const m of llmsTxt.matchAll(/\bkinds? ([0-9]+)(?: and ([0-9]+))?/g)) {
      kinds.add(m[1]);
      if (m[2]) kinds.add(m[2]);
    }
    expect(kinds.size).toBeGreaterThan(0);
    for (const kind of kinds) {
      // A kind constant or literal: `kind: 1063`, `kinds: [0]`, `_KIND = 36787`.
      const used = new RegExp(`(kinds?:\\s*\\[?|KIND\\s*=\\s*)${kind}\\b`).test(ALL_SOURCE);
      expect(used, `llms.txt names kind ${kind}`).toBe(true);
    }
  });
});
