import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./nostrSigner', () => ({
  hasSigner: vi.fn(() => false),
  checkSignerConnection: vi.fn(async () => ({ connected: true })),
}));
vi.mock('./emailSession', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./emailSession')>()),
  isEmailLoggedIn: vi.fn(() => false),
  getEmailSession: vi.fn(() => ({ session: 's', emailHash: 'email-hash', createdAt: 1 })),
}));
vi.mock('./hostedFeed', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./hostedFeed')>()),
  getHostedFeedInfo: vi.fn(() => null),
  saveHostedFeedInfo: vi.fn(),
  createHostedFeed: vi.fn(),
  createHostedFeedWithNostr: vi.fn(),
  createHostedFeedWithEmail: vi.fn(),
  updateHostedFeed: vi.fn(),
  updateHostedFeedWithNostr: vi.fn(),
  updateHostedFeedWithEmail: vi.fn(),
}));

import { createFeedAsSignedIn, publishPublisherFeed } from './publisherPublish';
import { FEED_EXISTS_NOT_OWNED } from './claimHostedFeed';
import { createEmptyPublisherFeed } from '../types/feed';
import {
  HostedFeedError,
  createHostedFeed,
  createHostedFeedWithEmail,
  createHostedFeedWithNostr,
  getHostedFeedInfo,
  saveHostedFeedInfo,
  updateHostedFeed,
  updateHostedFeedWithEmail,
  updateHostedFeedWithNostr,
  type HostedFeedInfo
} from './hostedFeed';
import { hasSigner } from './nostrSigner';
import { isEmailLoggedIn } from './emailSession';

const GUID = 'e3e2e758-6c83-41e3-87f2-d3c64d3011f8';
const feed = { ...createEmptyPublisherFeed(), title: 'Label', podcastGuid: GUID };
const publish = (nostrPubkey?: string) => publishPublisherFeed(feed, {
  hostCatalogFeeds: false, updateCatalogFeeds: false, linkNostr: !!nostrPubkey, nostrPubkey, onProgress: () => {}
});

const signedIn = (...accounts: ('nostr' | 'email')[]) => {
  vi.mocked(hasSigner).mockReturnValue(accounts.includes('nostr'));
  vi.mocked(isEmailLoggedIn).mockReturnValue(accounts.includes('email'));
};
const saved = () => vi.mocked(saveHostedFeedInfo).mock.calls.at(-1)?.[1];
const record = (extra: Partial<HostedFeedInfo> = {}): HostedFeedInfo => ({ feedId: GUID, editToken: '', createdAt: 1, lastUpdated: 1, ...extra });
const refused = new HostedFeedError('Invalid credentials', 403);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getHostedFeedInfo).mockReturnValue(null);
  for (const create of [createHostedFeed, createHostedFeedWithNostr, createHostedFeedWithEmail]) {
    vi.mocked(create).mockResolvedValue({ feedId: GUID, url: 'https://musicsideproject.com/new' } as never);
  }
  for (const update of [updateHostedFeed, updateHostedFeedWithNostr, updateHostedFeedWithEmail]) {
    vi.mocked(update).mockResolvedValue({ success: true } as never);
  }
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true }) })));
});

describe('publishing a new publisher feed', () => {
  it('belongs to the signed-in email account', async () => {
    signedIn('email');
    const result = await publish();
    expect(result.success).toBe(true);
    expect(createHostedFeedWithEmail).toHaveBeenCalledOnce();
    expect(createHostedFeed).not.toHaveBeenCalled();
    expect(saved()).toMatchObject({ ownerEmailHash: 'email-hash', editToken: expect.stringMatching(/.{20,}/) });
    expect(result.hostedInfo?.editToken).toBe(saved()?.editToken);
  });

  it('belongs to the Nostr identity when both are signed in', async () => {
    signedIn('nostr', 'email');
    await publish('pubkey');
    expect(createHostedFeedWithNostr).toHaveBeenCalledOnce();
    expect(saved()).toMatchObject({ ownerPubkey: 'pubkey' });
    expect(saved()).not.toHaveProperty('ownerEmailHash');
  });

  it('has only its edit token when nobody is signed in', async () => {
    signedIn();
    await publish();
    expect(createHostedFeed).toHaveBeenCalledOnce();
    expect(saved()).not.toHaveProperty('ownerPubkey');
    expect(saved()).not.toHaveProperty('ownerEmailHash');
  });
});

describe('createFeedAsSignedIn (Host on MSP in the publisher editor)', () => {
  const host = (nostrPubkey?: string) => createFeedAsSignedIn('<rss/>', 'Label', GUID, nostrPubkey);

  it('makes the signed-in email account the owner', async () => {
    signedIn('email');
    expect(await host()).toMatchObject({ url: 'https://musicsideproject.com/new' });
    expect(createHostedFeedWithEmail).toHaveBeenCalledWith('<rss/>', 'Label', GUID, saved()?.editToken);
    expect(saved()).toMatchObject({ feedId: GUID, ownerEmailHash: 'email-hash' });
  });

  it('prefers the Nostr identity, and needs its signer', async () => {
    signedIn('nostr', 'email');
    await host('pubkey');
    expect(saved()).toMatchObject({ ownerPubkey: 'pubkey' });
    signedIn('email');
    await host('pubkey');
    expect(saved()).toMatchObject({ ownerEmailHash: 'email-hash' });
    expect(saved()).not.toHaveProperty('ownerPubkey');
  });

  it('keeps the edit token when nobody is signed in, and records nothing when the create fails', async () => {
    signedIn();
    await host();
    expect(createHostedFeed).toHaveBeenCalledWith('<rss/>', 'Label', GUID, saved()?.editToken);
    expect(saved()?.editToken).toMatch(/.{20,}/);
    vi.mocked(saveHostedFeedInfo).mockClear();
    vi.mocked(createHostedFeed).mockRejectedValue(new HostedFeedError('Failed to create feed', 500));
    await expect(host()).rejects.toThrow('Failed to create feed');
    expect(saveHostedFeedInfo).not.toHaveBeenCalled();
  });
});

describe('publishing a publisher feed that is on MSP already', () => {
  const exists = new HostedFeedError('Feed already exists for this podcast.', 409);
  beforeEach(() => {
    for (const create of [createHostedFeed, createHostedFeedWithNostr, createHostedFeedWithEmail]) {
      vi.mocked(create).mockRejectedValue(exists);
    }
  });

  it('saves it as its email owner, with no new token to keep', async () => {
    signedIn('email');
    const result = await publish();
    expect(result).toMatchObject({ success: true, feedUrl: `https://musicsideproject.com/api/hosted/${GUID}.xml` });
    expect(updateHostedFeedWithEmail).toHaveBeenCalledOnce();
    expect(saved()).toMatchObject({ editToken: '', ownerEmailHash: 'email-hash' });
    expect(result.hostedInfo).toBeUndefined();
  });

  it('tries the email account when the Nostr identity does not own it', async () => {
    signedIn('nostr', 'email');
    vi.mocked(updateHostedFeedWithNostr).mockRejectedValue(refused);
    expect((await publish('pubkey')).success).toBe(true);
    expect(saved()).toMatchObject({ ownerEmailHash: 'email-hash' });
    expect(saved()).not.toHaveProperty('ownerPubkey');
  });

  it('says so when no signed-in account owns it', async () => {
    signedIn('email');
    vi.mocked(updateHostedFeedWithEmail).mockRejectedValue(refused);
    expect(await publish()).toMatchObject({ success: false, error: FEED_EXISTS_NOT_OWNED });
    expect(saveHostedFeedInfo).not.toHaveBeenCalled();
  });
});

describe('updating a publisher feed this browser has a record of', () => {
  it('saves as the email owner when the record has no token', async () => {
    signedIn('email');
    vi.mocked(getHostedFeedInfo).mockReturnValue(record({ ownerEmailHash: 'email-hash' }));
    expect((await publish()).success).toBe(true);
    expect(updateHostedFeedWithEmail).toHaveBeenCalledOnce();
    expect(updateHostedFeed).not.toHaveBeenCalled();
    expect(saved()).toMatchObject({ ownerEmailHash: 'email-hash', createdAt: 1 });
  });

  it('uses the token when the record has one', async () => {
    signedIn();
    vi.mocked(getHostedFeedInfo).mockReturnValue(record({ editToken: 'token' }));
    expect((await publish()).success).toBe(true);
    expect(vi.mocked(updateHostedFeed).mock.calls[0].slice(0, 2)).toEqual([GUID, 'token']);
  });

  it('sends nothing and says so when there is no token and nobody is signed in', async () => {
    signedIn();
    vi.mocked(getHostedFeedInfo).mockReturnValue(record({ ownerEmailHash: 'email-hash' }));
    expect(await publish()).toMatchObject({ success: false, error: FEED_EXISTS_NOT_OWNED });
    expect(updateHostedFeed).not.toHaveBeenCalled();
  });
});
