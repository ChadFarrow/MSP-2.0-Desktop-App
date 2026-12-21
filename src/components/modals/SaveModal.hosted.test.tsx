import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '../../test/utils';
import { SaveModal } from './SaveModal';
import { generateTestAlbum } from '../../utils/testData';
import { pendingHostedStorage } from '../../utils/storage';
import type { Album } from '../../types/feed';
import { getHostedFeedInfo, saveHostedFeedInfo, updateHostedFeed, createHostedFeed } from '../../utils/hostedFeed';

vi.mock('../../store/nostrStore', () => ({
  useNostr: () => ({ state: { isLoggedIn: false, user: null } })
}));

// The saves only. "Link Credentials" runs for real (linkHostedFeed.ts) on a stubbed fetch.
vi.mock('../../utils/hostedFeed', async importOriginal => ({
  ...await importOriginal<typeof import('../../utils/hostedFeed')>(),
  getHostedFeedInfo: vi.fn(),
  saveHostedFeedInfo: vi.fn(),
  updateHostedFeed: vi.fn(),
  createHostedFeed: vi.fn()
}));

const GUID = '9b2c1f4e-1111-4222-8333-444455556666';
const OLD_ID = '1b2c1f4e-1111-4222-8333-444455556666';
const TOKEN = 't'.repeat(40);
const RECORD = { feedId: GUID, editToken: TOKEN, createdAt: 1, lastUpdated: 1 };

let live: Record<string, { guid: string; isDraft?: boolean }>;
let requests: string[];

function openHosted(changes: Partial<Album> = {}) {
  const album = { ...generateTestAlbum(), podcastGuid: GUID, ...changes };
  render(<SaveModal onClose={vi.fn()} album={album} isDirty={false} isLoggedIn={false} />);
  fireEvent.click(screen.getByRole('button', { name: /Save Destination/ }));
  fireEvent.click(screen.getByRole('option', { name: /Host on MSP/ }));
}

function link(feedId: string, token = TOKEN) {
  fireEvent.click(screen.getByRole('button', { name: /Restore existing feed/ }));
  const [id, secret] = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="text"], input[type="password"]')).slice(-2);
  fireEvent.change(id, { target: { value: feedId } });
  fireEvent.change(secret, { target: { value: token } });
  fireEvent.click(screen.getByRole('button', { name: 'Link Credentials' }));
}

const draftBox = () => screen.getByLabelText(/Draft mode/) as HTMLInputElement;
const upload = () => fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
const sentDraft = () => vi.mocked(updateHostedFeed).mock.calls.at(-1)?.[4];

beforeEach(() => {
  live = {};
  requests = [];
  vi.mocked(getHostedFeedInfo).mockReset().mockReturnValue(null);
  vi.mocked(saveHostedFeedInfo).mockReset();
  vi.mocked(createHostedFeed).mockReset();
  vi.mocked(updateHostedFeed).mockReset().mockResolvedValue({ success: true });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    requests.push(`${init.method ?? 'GET'} ${url}`);
    const feed = live[url.split('/').pop()!.replace('.xml', '')];
    if (!feed) return new Response(JSON.stringify({ error: 'Feed not found' }), { status: 404 });
    if (init.method !== 'PATCH') {
      return new Response(`<?xml version="1.0"?><rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel><title>Live Album</title><podcast:guid>${feed.guid}</podcast:guid></channel></rss>`);
    }
    if (new Headers(init.headers).get('X-Edit-Token') !== TOKEN) return new Response(JSON.stringify({ error: 'Invalid edit token' }), { status: 403 });
    return new Response(JSON.stringify({ tokenValid: true, isDraft: feed.isDraft === true }));
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// Ported from the web repo's SaveModal.tsx (MSP-2.0#240), which the sync could not bring.
describe('Link Credentials', () => {
  it('links the feed and sends none of its content', async () => {
    live[GUID] = { guid: GUID };
    openHosted();
    link(GUID);
    await waitFor(() => expect(screen.getByText(/Credentials linked\. The feed on MSP is unchanged/)).toBeInTheDocument());
    expect(updateHostedFeed).not.toHaveBeenCalled();
    expect(requests).toEqual([expect.stringMatching(new RegExp(`^PATCH .*/api/hosted/${GUID}$`))]);
    expect(saveHostedFeedInfo).toHaveBeenCalledWith(GUID, expect.objectContaining({ feedId: GUID, editToken: TOKEN }));
  });

  it('shows that the feed is a draft, and the next upload keeps it one', async () => {
    live[GUID] = { guid: GUID, isDraft: true };
    vi.mocked(updateHostedFeed).mockResolvedValue({ success: true, isDraft: true });
    openHosted();
    link(GUID);
    await waitFor(() => expect(screen.getByText('DRAFT')).toBeInTheDocument());
    expect(draftBox().checked).toBe(true);
    upload();
    await waitFor(() => expect(screen.getByText('Feed updated as draft!')).toBeInTheDocument());
    expect(sentDraft()).toBeUndefined();
  });

  it('keeps a draft box that the person ticked before linking', async () => {
    live[GUID] = { guid: GUID };
    openHosted();
    fireEvent.click(draftBox());
    link(GUID);
    await waitFor(() => expect(screen.getByText(/Credentials linked/)).toBeInTheDocument());
    expect(draftBox().checked).toBe(true);
    upload();
    await waitFor(() => expect(sentDraft()).toBe(true));
  });

  it('links an old feed id by the GUID inside the feed, and keeps the old address updated', async () => {
    live[OLD_ID] = { guid: GUID };
    openHosted();
    link(OLD_ID);
    await waitFor(() => expect(screen.getByText('Feed Migration')).toBeInTheDocument());
    expect(saveHostedFeedInfo).toHaveBeenCalledWith(GUID, expect.objectContaining({ feedId: OLD_ID }));
  });

  it.each([
    ['a token for another feed', OLD_ID, TOKEN, /This token is for another feed, "Live Album"/],
    ['a wrong token', GUID, 'wrong', /Invalid edit token/]
  ])('refuses %s and saves nothing', async (_name, id, token, text) => {
    live[OLD_ID] = { guid: '5b2c1f4e-1111-4222-8333-444455556666' };
    live[GUID] = { guid: GUID };
    openHosted();
    link(id, token);
    await waitFor(() => expect(screen.getByText(text)).toBeInTheDocument());
    expect(saveHostedFeedInfo).not.toHaveBeenCalled();
    expect(updateHostedFeed).not.toHaveBeenCalled();
  });
});

describe('the draft state of a hosted feed', () => {
  it('is left to the server until the person changes the box, and then follows its answer', async () => {
    vi.mocked(getHostedFeedInfo).mockReturnValue(RECORD);
    vi.mocked(updateHostedFeed).mockResolvedValue({ success: true, isDraft: true });
    openHosted();
    expect(draftBox().checked).toBe(false);
    upload();
    await waitFor(() => expect(screen.getByText('Feed updated as draft!')).toBeInTheDocument());
    expect(sentDraft()).toBeUndefined();
    expect(draftBox().checked).toBe(true);
    expect(saveHostedFeedInfo).toHaveBeenLastCalledWith(GUID, expect.objectContaining({ isDraft: true }));
  });

  it('is sent when the person publishes the draft', async () => {
    vi.mocked(getHostedFeedInfo).mockReturnValue({ ...RECORD, isDraft: true });
    openHosted();
    fireEvent.click(draftBox());
    upload();
    await waitFor(() => expect(screen.getByText('Feed updated!')).toBeInTheDocument());
    expect(sentDraft()).toBe(false);
  });

  it('is shown for a feed that was just imported with its credentials', () => {
    vi.spyOn(pendingHostedStorage, 'load').mockReturnValue({ ...RECORD, isDraft: true });
    openHosted();
    expect(draftBox().checked).toBe(true);
  });

  it('is shown for a feed at an old address', () => {
    vi.mocked(getHostedFeedInfo).mockReturnValue({ ...RECORD, feedId: OLD_ID, isDraft: true });
    openHosted();
    expect(draftBox().checked).toBe(true);
  });
});

// The rules live in feedChecks.ts, so the dialog refuses what the Feed check panel lists.
describe('the Save gate', () => {
  const payee = (address: string, split = 100) => ({ recipients: [{ name: 'Alice', address, split, type: 'lnaddress' as const }] });

  it.each([
    ['a Nostr key as a payee', payee('a'.repeat(64)), /Value recipient "Alice" needs a Lightning address/],
    ['a payee with no split', payee('alice@example.com', 0), /Value recipient "Alice" needs a split %/]
  ])('refuses %s before it uploads', async (_name, value, text) => {
    vi.mocked(getHostedFeedInfo).mockReturnValue(RECORD);
    openHosted({ value: { ...generateTestAlbum().value, ...value } as Album['value'] });
    upload();
    await waitFor(() => expect(screen.getByText(text)).toBeInTheDocument());
    expect(updateHostedFeed).not.toHaveBeenCalled();
  });

  it('refuses to host a new feed whose GUID is not a UUID', async () => {
    openHosted({ podcastGuid: 'my-album' });
    fireEvent.click(screen.getByLabelText(/I have saved my edit token/));
    upload();
    await waitFor(() => expect(screen.getByText(/must be a UUID to host on MSP/)).toBeInTheDocument());
    expect(createHostedFeed).not.toHaveBeenCalled();
  });
});
