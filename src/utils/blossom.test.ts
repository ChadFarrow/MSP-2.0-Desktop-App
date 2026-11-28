import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createEmptyAlbum, createEmptyPublisherFeed } from '../types/feed';
import { hexToNpub } from './nostr';

// The stable URL a Blossom save hands out ("Stable Feed URL (for podcast apps)")
// is also the URL the Save modal pre-fills for Podcast Index and podping. It
// must name the canonical domain whatever page made it: a save on
// new.musicsideproject.com, a preview deploy, localhost or the desktop app's
// webview once wrote that host into the URL.

const PUBKEY = 'a'.repeat(64);
const NPUB = hexToNpub(PUBKEY);

vi.mock('./nostrSigner', () => ({
  hasSigner: () => true,
  getPublicKeyWithTimeout: async () => 'a'.repeat(64),
  signEventWithTimeout: async (event: object) => ({ ...event, id: 'e'.repeat(64), sig: 'f'.repeat(128) }),
}));

const publishEventToRelays = vi.fn();
vi.mock('./nostrRelay', () => ({
  DEFAULT_RELAYS: ['wss://relay.example'],
  publishEventToRelays: (...args: unknown[]) => publishEventToRelays(...args),
}));

const fetchMock = vi.fn();

function onPage(origin: string) {
  vi.stubGlobal('window', { location: { origin } });
}

beforeEach(() => {
  vi.stubEnv('VITE_CANONICAL_URL', '');
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset().mockResolvedValue({
    ok: true,
    json: async () => ({ url: 'https://blossom.example/abc.xml' }),
  });
  publishEventToRelays.mockReset().mockResolvedValue({ successCount: 1, results: [] });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('uploadFeedToBlossom stable URL', () => {
  it('names the canonical domain for an album saved on new.musicsideproject.com', async () => {
    onPage('https://new.musicsideproject.com');
    const { uploadFeedToBlossom } = await import('./blossom');
    const album = { ...createEmptyAlbum(), title: 'Test Album', podcastGuid: 'album-guid-1' };

    const result = await uploadFeedToBlossom(album, 'album', 'https://blossom.example');

    expect(result.success).toBe(true);
    expect(result.url).toBe('https://blossom.example/abc.xml');
    expect(result.stableUrl).toBe(`https://musicsideproject.com/api/feed/${NPUB}/album-guid-1.xml`);
  });

  it('names the canonical domain for a publisher feed saved on a preview deploy', async () => {
    onPage('https://msp-2-0-git-some-branch-chadfs-projects.vercel.app');
    const { uploadFeedToBlossom } = await import('./blossom');
    const publisher = { ...createEmptyPublisherFeed(), title: 'Test Label', podcastGuid: 'publisher-guid-1' };

    const result = await uploadFeedToBlossom(publisher, 'publisher', 'https://blossom.example/');

    expect(result.stableUrl).toBe(`https://musicsideproject.com/api/feed/${NPUB}/publisher-guid-1.xml`);
  });

  it('takes VITE_CANONICAL_URL without its trailing slash, as buildHostedUrl() does', async () => {
    onPage('http://localhost:5173');
    vi.stubEnv('VITE_CANONICAL_URL', 'https://example.org/');
    const { uploadFeedToBlossom } = await import('./blossom');
    const album = { ...createEmptyAlbum(), title: 'Test Album', podcastGuid: 'album-guid-2' };

    const result = await uploadFeedToBlossom(album, 'album', 'https://blossom.example');

    expect(result.stableUrl).toBe(`https://example.org/api/feed/${NPUB}/album-guid-2.xml`);
  });

  it('gives no stable URL when the NIP-94 metadata event reached no relay', async () => {
    onPage('https://musicsideproject.com');
    publishEventToRelays.mockResolvedValue({ successCount: 0, results: [] });
    const { uploadFeedToBlossom } = await import('./blossom');
    const album = { ...createEmptyAlbum(), title: 'Test Album', podcastGuid: 'album-guid-3' };

    const result = await uploadFeedToBlossom(album, 'album', 'https://blossom.example');

    expect(result.success).toBe(true);
    expect(result.stableUrl).toBeUndefined();
  });
});

describe('uploadToBlossom stable URL', () => {
  it('names the canonical domain for a save on localhost', async () => {
    onPage('http://localhost:5173');
    const { uploadToBlossom } = await import('./blossom');
    const album = { ...createEmptyAlbum(), title: 'Test Album', podcastGuid: 'album-guid-4' };

    const result = await uploadToBlossom(album, 'https://blossom.example');

    expect(result.stableUrl).toBe(`https://musicsideproject.com/api/feed/${NPUB}/album-guid-4.xml`);
  });
});
