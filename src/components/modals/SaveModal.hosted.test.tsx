import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '../../test/utils';
import { save, message } from '@tauri-apps/plugin-dialog';
import { writeTextFile } from '@tauri-apps/plugin-fs';
import { SaveModal } from './SaveModal';
import { generateTestAlbum } from '../../utils/testData';
import * as nostrSigner from '../../utils/nostrSigner';
import { pendingHostedStorage } from '../../utils/storage';
import type { Album } from '../../types/feed';
import { getHostedFeedInfo, saveHostedFeedInfo, clearHostedFeedInfo, updateHostedFeed, createHostedFeed, createHostedFeedWithNostr } from '../../utils/hostedFeed';

let user: { pubkey: string } | null = null;
vi.mock('../../store/nostrStore', () => ({
  useNostr: () => ({ state: { isLoggedIn: !!user, user } })
}));

// The desktop app's own save window and file write.
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn(), message: vi.fn() }));
vi.mock('@tauri-apps/plugin-fs', () => ({ writeTextFile: vi.fn() }));

// The saves only. "Link Credentials" runs for real (linkHostedFeed.ts) on a stubbed fetch.
vi.mock('../../utils/hostedFeed', async importOriginal => ({
  ...await importOriginal<typeof import('../../utils/hostedFeed')>(),
  getHostedFeedInfo: vi.fn(),
  saveHostedFeedInfo: vi.fn(),
  clearHostedFeedInfo: vi.fn(),
  updateHostedFeed: vi.fn(),
  createHostedFeed: vi.fn(),
  createHostedFeedWithNostr: vi.fn()
}));

const GUID = '9b2c1f4e-1111-4222-8333-444455556666';
const OLD_ID = '1b2c1f4e-1111-4222-8333-444455556666';
const TOKEN = 't'.repeat(40);
const RECORD = { feedId: GUID, editToken: TOKEN, createdAt: 1, lastUpdated: 1 };

let live: Record<string, { guid: string; isDraft?: boolean }>;
let requests: string[];

const onClose = vi.fn();

function openHosted(changes: Partial<Album> = {}) {
  const album = { ...generateTestAlbum(), podcastGuid: GUID, ...changes };
  render(<SaveModal onClose={onClose} album={album} isDirty={false} isLoggedIn={!!user} />);
  fireEvent.click(screen.getByRole('combobox', { name: /Save Destination/ }));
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
const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.click(button(name));
const sentDraft = () => vi.mocked(updateHostedFeed).mock.calls.at(-1)?.[4];

beforeEach(() => {
  live = {};
  requests = [];
  user = null;
  onClose.mockReset();
  vi.mocked(clearHostedFeedInfo).mockReset();
  vi.mocked(getHostedFeedInfo).mockReset().mockReturnValue(null);
  vi.mocked(saveHostedFeedInfo).mockReset();
  vi.mocked(createHostedFeed).mockReset();
  vi.mocked(createHostedFeedWithNostr).mockReset();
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
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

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

// MSP-2.0#246: an upload saves both addresses of a feed whose feed id is not its GUID.
describe('a feed at an old address', () => {
  const oldSave = () => vi.mocked(updateHostedFeed).mock.calls.find(([id]) => id === OLD_ID);
  beforeEach(() => {
    vi.mocked(getHostedFeedInfo).mockReturnValue({ ...RECORD, feedId: OLD_ID });
    vi.mocked(createHostedFeed).mockImplementation(async (_xml, _title, _guid, _token, isDraft) => ({ feedId: GUID, editToken: TOKEN, url: '', blobUrl: '', isDraft }));
  });

  it('is saved as a draft at both addresses when the person ticks the box', async () => {
    openHosted();
    fireEvent.click(draftBox());
    upload();
    await waitFor(() => expect(screen.getByText(/Feed saved as draft! Podcast Index not notified/)).toBeInTheDocument());
    expect(oldSave()?.[4]).toBe(true);
    expect(vi.mocked(createHostedFeed).mock.calls[0][4]).toBe(true);
  });

  it('stays a draft at the old address when the person publishes it', async () => {
    vi.mocked(getHostedFeedInfo).mockReturnValue({ ...RECORD, feedId: OLD_ID, isDraft: true });
    openHosted();
    fireEvent.click(draftBox());
    upload();
    await waitFor(() => expect(createHostedFeed).toHaveBeenCalled());
    expect(oldSave()?.[4]).toBeUndefined();
    expect(vi.mocked(createHostedFeed).mock.calls[0][4]).toBe(false);
  });

  it('is left alone by an upload after Unlink', async () => {
    openHosted();
    press('Unlink');
    press('Unlink without saving');
    expect(screen.queryByText('Feed Migration')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByLabelText(/I have saved my edit token/));
    upload();
    await waitFor(() => expect(createHostedFeed).toHaveBeenCalled());
    expect(updateHostedFeed).not.toHaveBeenCalled();
    expect(vi.mocked(createHostedFeed).mock.calls[0][3]).not.toBe(TOKEN);
  });

  // MSP-2.0#249: the record on this computer is the new address's after the upload.
  it('shows that its save failed, and saves it again on request', async () => {
    vi.mocked(updateHostedFeed).mockRejectedValue(new Error('Store is down'));
    openHosted();
    upload();
    await waitFor(() => expect(screen.getByText('The old URL was not updated', { exact: false })).toBeInTheDocument());
    expect(screen.getByRole('alert')).toHaveTextContent('Store is down');
    expect(screen.getByRole('alert')).toHaveTextContent(OLD_ID);
    expect(screen.getByText(/^Feed migrated to new URL!/)).toBeInTheDocument();

    press('Try the old URL again');
    await waitFor(() => expect(screen.getByText(/The old URL is still not updated\./)).toBeInTheDocument());
    vi.mocked(updateHostedFeed).mockResolvedValue({ success: true });
    press('Try the old URL again');
    await waitFor(() => expect(screen.getByText('Old URL updated!')).toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(vi.mocked(updateHostedFeed).mock.calls.map(([id, token]) => [id, token])).toEqual(Array(3).fill([OLD_ID, TOKEN]));
  });

  it('keeps the dialog open with the notice, also after one more upload', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(updateHostedFeed).mockRejectedValueOnce(new Error('Store is down'));
    openHosted();
    upload();
    await waitFor(() => expect(screen.getByText(/^Feed migrated to new URL!/)).toBeInTheDocument());
    upload();
    await waitFor(() => expect(screen.getByText('Feed updated!')).toBeInTheDocument());
    vi.advanceTimersByTime(5000);
    expect(screen.getByRole('alert')).toHaveTextContent(OLD_ID);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says that both addresses were saved when they were', async () => {
    openHosted();
    upload();
    await waitFor(() => expect(screen.getByText(/Feed migrated to new URL and legacy URL updated!/)).toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

// MSP-2.0#249: Unlink deletes the only copy of the edit token on this computer.
describe('Unlink', () => {
  const question = () => screen.queryByRole('group', { name: 'Unlink this feed?' });
  beforeEach(() => { vi.mocked(getHostedFeedInfo).mockReturnValue(RECORD); });

  it('asks first, and deletes nothing when the person keeps the feed', () => {
    openHosted();
    press('Unlink');
    expect(question()).toHaveTextContent(/deletes the feed's edit token/);
    expect(clearHostedFeedInfo).not.toHaveBeenCalled();
    press('Keep linked');
    expect(question()).not.toBeInTheDocument();
    expect(clearHostedFeedInfo).not.toHaveBeenCalled();
    expect(button('Unlink')).toBeEnabled();
  });

  it('deletes the token after the answer', () => {
    openHosted();
    press('Unlink');
    press('Unlink without saving');
    expect(clearHostedFeedInfo).toHaveBeenCalledWith(GUID);
    expect(screen.getByText('Feed unlinked from this browser')).toBeInTheDocument();
    expect(question()).not.toBeInTheDocument();
  });

  // The record can name an owner that MSP does not have, so it is no proof.
  it('asks for a feed that is linked to the signed-in account too, and does not call the token needless', () => {
    user = { pubkey: 'a'.repeat(64) };
    vi.mocked(getHostedFeedInfo).mockReturnValue({ ...RECORD, ownerPubkey: user.pubkey });
    openHosted();
    press('Unlink');
    expect(question()).toHaveTextContent(/Without the token you cannot update or delete this feed/);
    expect(question()).not.toHaveTextContent(/Your account owns this feed/);
  });

  it('does not ask when an account owns the feed and there is no token here', () => {
    user = { pubkey: 'a'.repeat(64) };
    vi.mocked(getHostedFeedInfo).mockReturnValue({ ...RECORD, editToken: '', ownerPubkey: user.pubkey });
    openHosted();
    press('Unlink');
    expect(question()).not.toBeInTheDocument();
    expect(clearHostedFeedInfo).toHaveBeenCalledWith(GUID);
  });

  it('waits for an upload that runs, because the upload writes the record again', async () => {
    let finish!: () => void;
    vi.mocked(updateHostedFeed).mockReturnValue(new Promise(resolve => { finish = () => resolve({ success: true }); }));
    openHosted();
    press('Unlink');
    upload();
    await waitFor(() => expect(button('Unlink')).toBeDisabled());
    expect(question()).not.toBeInTheDocument();
    finish();
    await waitFor(() => expect(button('Unlink')).toBeEnabled());
    expect(clearHostedFeedInfo).not.toHaveBeenCalled();
  });

  describe('in the desktop app', () => {
    beforeEach(() => { vi.stubGlobal('__TAURI_INTERNALS__', {}); });
    const open = () => { openHosted(); press('Unlink'); press('Save token'); };

    it('saves the token where the person says, and then offers a plain Unlink', async () => {
      vi.mocked(save).mockResolvedValue('/backup.json');
      vi.mocked(writeTextFile).mockResolvedValue();
      open();
      await waitFor(() => expect(button('Save token again')).toBeInTheDocument());
      const [path, text] = vi.mocked(writeTextFile).mock.calls[0];
      expect(path).toBe('/backup.json');
      expect(JSON.parse(text)).toMatchObject({ feedId: GUID, editToken: TOKEN });
      expect(clearHostedFeedInfo).not.toHaveBeenCalled();
      press('Unlink');
      expect(clearHostedFeedInfo).toHaveBeenCalledWith(GUID);
    });

    it.each([
      ['the person cancels the save window', () => { vi.mocked(save).mockResolvedValue(null); }, null],
      ['the write fails', () => { vi.mocked(save).mockResolvedValue('/backup.json'); vi.mocked(writeTextFile).mockRejectedValue('disk full'); }, /Could not save the backup file: disk full/]
    ])('does not call the token saved when %s', async (_name, setUp, text) => {
      setUp();
      open();
      await waitFor(() => expect(save).toHaveBeenCalled());
      if (text) await waitFor(() => expect(message).toHaveBeenCalledWith(expect.stringMatching(text), expect.anything()));
      expect(button('Unlink without saving')).toBeInTheDocument();
      expect(button('Save token')).toBeInTheDocument();
    });
  });
});

describe('the record of a new feed of a signed-in person', () => {
  it.each([
    ['names the account when its signer answered', true, 'a'.repeat(64)],
    ['names no owner when there is no signer, because MSP got none', false, undefined]
  ])('%s', async (_name, signer, owner) => {
    user = { pubkey: 'a'.repeat(64) };
    vi.spyOn(nostrSigner, 'hasSigner').mockReturnValue(signer);
    for (const create of [createHostedFeed, createHostedFeedWithNostr]) vi.mocked(create).mockResolvedValue({ feedId: GUID, editToken: TOKEN, url: '', blobUrl: '' });
    openHosted();
    fireEvent.click(screen.getByLabelText(/I have saved my edit token/));
    upload();
    await waitFor(() => expect(saveHostedFeedInfo).toHaveBeenCalled());
    const record = vi.mocked(saveHostedFeedInfo).mock.calls.at(-1)![1];
    expect(record.ownerPubkey).toBe(owner);
    expect(record.editToken).not.toBe('');
    expect(createHostedFeedWithNostr).toHaveBeenCalledTimes(signer ? 1 : 0);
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
