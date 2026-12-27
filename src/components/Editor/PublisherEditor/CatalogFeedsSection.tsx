import { useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent } from 'react';
import './CatalogFeedsSection.css';
import type { PublisherFeed } from '../../../types/feed';
import { createEmptyRemoteItem } from '../../../types/feed';
import type { FeedAction } from '../../../store/feedStore';
import { useNostr } from '../../../store/nostrStore';
import { useExperimental } from '../../../store/experimentalStore';
import { createAdminAuthHeader } from '../../../utils/adminAuth';
import { checkSignerConnection } from '../../../utils/nostrSigner';
import { getFeedUrlError, normalizeFeedUrl } from '../../../utils/urlValidation';
import { verifyFeedUrl, isGuardRefusal, FORCED_SUBMIT_NOTE } from '../../../utils/verifyFeedUrl';
import { PUBLISHER_ROLES, catalogRole, withRole } from '../../../utils/publisherRole';
import { RolePicker } from '../../RolePicker';
import { getPlatformHost, isMspHosted, linkBackMessage, platformRefusal, platformWarning } from '../../../utils/publisherControl';
import { buildHostedUrl } from '../../../utils/hostedFeed';
import type { LinkBackState } from './useLinkBackStatus';
import { BetaTag } from '../../BetaTag';
import { FieldLabel } from '../../FieldLabel';
import { LiveStatus } from '../../LiveStatus';
import { InfoIcon } from '../../InfoIcon';
import { Toggle } from '../../Toggle';
import { Section } from '../../Section';
import { apiFetch, resolveApiUrl } from '../../../utils/api';

interface SearchResult {
  id: number;
  title: string;
  podcastGuid: string;
  url: string;
  image: string;
  medium?: string;
}

// The mediums a catalog row can name. "" is "not stated": the generator then
// writes no medium attribute, and apps read the target feed's own.
const CATALOG_MEDIUMS = ['', 'music', 'musicL', 'video', 'videoL', 'publisher', 'podcast', 'podcastL', 'audiobook', 'film', 'newsletter', 'blog'];

interface MspFeed {
  feedId: string;
  title: string;
  author?: string;
  medium?: string;
  createdAt?: string;
}

// Field info for publisher-specific fields
const PUBLISHER_FIELD_INFO = {
  remoteItemFeedGuid: 'The podcast:guid of the feed you want to include in your publisher catalog. This is the unique identifier that links to the feed.',
  remoteItemFeedUrl: 'The URL of the RSS feed (optional but recommended). This helps apps find the feed if they cannot resolve the GUID.',
  remoteItemTitle: 'A display title for this feed (optional). If not provided, apps will fetch the title from the feed itself.',
  remoteItemMedium: 'What the catalog feed is, as its own <podcast:medium> says: music for an album, musicL for a playlist, video for a music video. Search and Refresh fill it from Podcast Index. "Not stated" writes no medium, and apps read the feed itself.',
  remoteItemPinned: 'Recommend this release as the first listen for someone new to your music. Written as <podcast:pinned feedGuid>: the proposed Podcasting 2.0 tag only pins an episode of the same feed, so naming a catalog feed is MSP\'s own extension, and no app reads it yet. The catalog order is not changed.',
  publisherRole: 'Sets one role on every catalog feed at once, for example Artist or Label. You can also set the roles of each feed below, for example Artist and Producer for one album. MSP writes them as rel on each catalog feed, and on the publisher reference of each album when you publish. "Not stated" writes nothing. rel is proposed in podcast-namespace PR #793. Beta feature.',
  itemRole: 'What this publisher is to this feed. The feed should name this publisher with the same roles, so the two feeds agree: when both state roles and they differ, apps ignore the link, and the check below this feed says so. With none on, MSP writes nothing. Beta feature.',
};

interface CatalogFeedsSectionProps {
  publisherFeed: PublisherFeed;
  dispatch: React.Dispatch<FeedAction>;
  linkBack: LinkBackState;
}

export function CatalogFeedsSection({ publisherFeed, dispatch, linkBack }: CatalogFeedsSectionProps) {
  const { state: nostrState } = useNostr();
  const { showBeta } = useExperimental();
  // Read three times by the catalog-wide role control, so computed once.
  const role = catalogRole(publisherFeed.remoteItems);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState('');

  // Refresh artwork state
  const [refreshingIndex, setRefreshingIndex] = useState<number | null>(null);

  // My MSP Feeds state
  const [myFeeds, setMyFeeds] = useState<MspFeed[]>([]);
  const [loadingMyFeeds, setLoadingMyFeeds] = useState(false);
  const [myFeedsError, setMyFeedsError] = useState('');
  const [showMyFeeds, setShowMyFeeds] = useState(false);

  // Submit to Podcast Index state
  const [hasSearched, setHasSearched] = useState(false);
  const [foundNothing, setFoundNothing] = useState(false);
  const [justAdded, setJustAdded] = useState<{ guid: string; title: string } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const browseRef = useRef<HTMLButtonElement>(null);
  // Only while it is true: not after a remove, and not for another publisher feed.
  const addedTitle = publisherFeed.remoteItems.some(item => item.feedGuid === justAdded?.guid) ? justAdded?.title : '';
  const [submitUrl, setSubmitUrl] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitResult, setSubmitResult] = useState<{ success: boolean; message: string } | null>(null);
  // Latch: set when the reachability check warns, so a second click submits anyway.
  const [bypassVerify, setBypassVerify] = useState(false);
  const submitUrlError = getFeedUrlError(submitUrl);

  // Refresh feed info from Podcast Index by GUID
  const handleRefreshArtwork = async (index: number) => {
    const item = publisherFeed.remoteItems[index];
    if (!item.feedGuid) return;

    setRefreshingIndex(index);
    try {
      const response = await apiFetch(`/api/pisearch?q=${encodeURIComponent(item.feedGuid)}`);
      const data = await response.json();

      if (response.ok && data.feeds && data.feeds.length > 0) {
        const feed = data.feeds[0];
        dispatch({
          type: 'UPDATE_REMOTE_ITEM',
          payload: {
            index,
            item: {
              ...item,
              image: feed.image || item.image,
              title: feed.title || item.title,
              // The feed's own medium, when PI reports one (#181).
              medium: feed.medium || item.medium,
              // PI's stored URLs can carry stray whitespace; this value ends up in
              // <podcast:remoteItem feedUrl>, so clean it on the way in.
              feedUrl: feed.url ? normalizeFeedUrl(feed.url) : item.feedUrl
            }
          }
        });
      }
    } catch {
      // Silent fail
    } finally {
      setRefreshingIndex(null);
    }
  };

  // Fetch user's own MSP-hosted feeds
  const handleFetchMyFeeds = async () => {
    if (!nostrState.isLoggedIn || !nostrState.user?.pubkey) return;

    setLoadingMyFeeds(true);
    setMyFeedsError('');
    setMyFeeds([]);
    setShowMyFeeds(true);

    const health = await checkSignerConnection();
    if (!health.connected) {
      setMyFeedsError(health.error ?? 'Nostr signer is not connected.');
      setLoadingMyFeeds(false);
      return;
    }

    try {
      const url = resolveApiUrl('/api/hosted/');
      const authHeader = await createAdminAuthHeader(url, 'GET');

      const response = await apiFetch('/api/hosted/', {
        headers: { 'Authorization': authHeader }
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to fetch feeds');
      }

      const data = await response.json();

      // Filter to only show feeds owned by the current user
      const userFeeds = (data.feeds || []).filter(
        (feed: MspFeed & { ownerPubkey?: string }) => feed.ownerPubkey === nostrState.user?.pubkey
      );

      // For each feed, try to extract medium from the XML
      const feedsWithMedium = await Promise.all(
        userFeeds.map(async (feed: MspFeed) => {
          try {
            const feedResponse = await apiFetch(`/api/hosted/${feed.feedId}.xml`);
            if (feedResponse.ok) {
              const xml = await feedResponse.text();
              // Extract medium from XML
              const mediumMatch = xml.match(/<podcast:medium>([^<]+)<\/podcast:medium>/);
              return { ...feed, medium: mediumMatch?.[1] || 'music' };
            }
          } catch {
            // Silent fail - default to music
          }
          return { ...feed, medium: 'music' };
        })
      );

      setMyFeeds(feedsWithMedium);
    } catch (err) {
      setMyFeedsError(err instanceof Error ? err.message : 'Failed to fetch feeds');
    } finally {
      setLoadingMyFeeds(false);
    }
  };

  // `detail` is 0 for a press by key or by a screen reader. The pressed button goes away
  // with its row or its list, so the focus needs a place; a mouse does not.
  const focusAfterKey = (e: MouseEvent, target?: HTMLElement | null) => {
    if (e.detail === 0) target?.focus();
  };
  const focusNextRow = (e: MouseEvent, fallback: HTMLElement | null) => {
    const list = e.currentTarget.parentElement?.parentElement;
    const buttons = [...(list?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
    const at = buttons.indexOf(e.currentTarget as HTMLElement);
    focusAfterKey(e, buttons[at + 1] ?? buttons[at - 1] ?? fallback);
  };
  // A held Enter presses again and again, and the focus is on the next Add by then. Only
  // Enter: a held Tab or arrow must go on.
  const oncePerPress = (e: KeyboardEvent) => { if (e.repeat && e.key === 'Enter') e.preventDefault(); };

  // Add feed from My MSP Feeds
  const handleAddFromMyFeeds = (feed: MspFeed, e: MouseEvent) => {
    // Check if already in catalog
    const alreadyExists = publisherFeed.remoteItems.some(item => item.feedGuid === feed.feedId);
    if (alreadyExists) return;

    const newItem = {
      ...createEmptyRemoteItem(),
      feedGuid: feed.feedId,
      // The canonical address, not this page's origin: the URL is written into the
      // published catalog, and a preview, an alias or the desktop app's webview
      // would otherwise put an address there that apps can't or shouldn't use.
      feedUrl: buildHostedUrl(feed.feedId),
      title: feed.title || 'Untitled Feed',
      medium: feed.medium
    };
    dispatch({ type: 'ADD_REMOTE_ITEM', payload: newItem });
    void linkBack.checkItems([newItem]);

    // Remove from displayed list
    setMyFeeds(prev => prev.filter(f => f.feedId !== feed.feedId));
    // An empty list now means "all added", not "nothing found".
    if (myFeeds.length === 1) setShowMyFeeds(false);
    setJustAdded({ guid: newItem.feedGuid, title: newItem.title });
    focusNextRow(e, browseRef.current);
  };

  const handleSearch = async () => {
    if (!searchQuery.trim()) return;

    setIsSearching(true);
    setSearchError('');
    setSearchResults([]);
    setHasSearched(false);
    setFoundNothing(false);
    setJustAdded(null);
    setSubmitUrl('');
    setSubmitResult(null);

    try {
      const response = await apiFetch(`/api/pisearch?q=${encodeURIComponent(searchQuery)}`);
      const data = await response.json();

      if (!response.ok) {
        setSearchError(data.error || 'Search failed');
        return;
      }

      setSearchResults(data.feeds || []);
      setHasSearched(true);
      setFoundNothing(!data.feeds?.length);
    } catch {
      setSearchError('Failed to search');
    } finally {
      setIsSearching(false);
    }
  };

  const handleAddFromSearch = (result: SearchResult, e: MouseEvent) => {
    // The button is disabled for these; this is the backstop.
    if (getPlatformHost(result.url)) return;
    const newItem = {
      ...createEmptyRemoteItem(),
      feedGuid: result.podcastGuid,
      feedUrl: normalizeFeedUrl(result.url),
      title: result.title,
      image: result.image,
      // The feed's own medium from Podcast Index; "music" only when PI has none (#181).
      medium: result.medium || 'music'
    };
    dispatch({ type: 'ADD_REMOTE_ITEM', payload: newItem });
    void linkBack.checkItems([newItem]);
    setSearchResults(prev => prev.filter(r => r.id !== result.id));
    setJustAdded({ guid: newItem.feedGuid, title: newItem.title });
    focusNextRow(e, searchRef.current);
  };

  const handleSubmitToPI = async () => {
    const feedUrl = normalizeFeedUrl(submitUrl);
    if (!feedUrl) return;
    setIsSubmitting(true);
    setSubmitResult(null);
    try {
      // Check the feed actually resolves, via /api/verify-feed-url rather than
      // /api/proxy-feed: this needs a verdict, not the bytes, and a verdict is
      // cheaper and safer to ask for.
      // The latch doubles as the override: set by this check or by a server
      // refusal, and cleared whenever the URL changes.
      const force = bypassVerify;
      if (!force) {
        const check = await verifyFeedUrl(feedUrl);
        if (!check.ok) {
          setSubmitResult({
            success: false,
            message: `${check.warning} Click again to submit anyway.`
          });
          setBypassVerify(true);
          return;
        }
      }

      // Submit to Podcast Index
      const response = await apiFetch('/api/pisubmit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: feedUrl, ...(force ? { force: true } : {}) })
      });
      const data = await response.json();
      if (response.ok && data.success) {
        setSubmitResult({
          success: true,
          message: `${data.message || 'Feed submitted! It may take a few minutes to be indexed.'}${force ? FORCED_SUBMIT_NOTE : ''}`
        });
      } else if (isGuardRefusal(data)) {
        setSubmitResult({ success: false, message: `${data.error} Click again to submit anyway.` });
        setBypassVerify(true);
      } else {
        setSubmitResult({ success: false, message: data.error || data.details?.description || 'Failed to submit feed' });
      }
    } catch {
      setSubmitResult({ success: false, message: 'Failed to submit feed' });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Section id="section-catalog-feeds" title="Catalog Feeds" icon="&#128218;">
      <p style={{ color: 'var(--text-secondary)', marginBottom: '16px', fontSize: '14px' }}>
        Add the feeds that belong to this publisher. Search by name, Podcast Index ID, or podcastindex.org URL.
        <strong style={{ display: 'block', marginTop: '8px', color: 'var(--text-primary)' }}>
          Note: All catalog feeds must be in the Podcast Index for the publisher reference to work.
        </strong>
      </p>

      {/* Publisher role, written as rel on both sides of each link (utils/publisherRole.ts).
          Beta: shown with Show Beta Features on, or when a catalog feed already
          states a role, so the toggle never hides what MSP writes. */}
      {(showBeta || role !== '') && (
        <div className="form-group beta-field" style={{ marginBottom: '20px' }}>
          <FieldLabel htmlFor="catalog-publisherRole" info={PUBLISHER_FIELD_INFO.publisherRole}>This publisher is <BetaTag /></FieldLabel>
          <select
            id="catalog-publisherRole"
            className="form-select"
            value={role ?? 'mixed'}
            // The role lives on the catalog items, so there is nothing to hold it yet.
            disabled={publisherFeed.remoteItems.length === 0}
            title={publisherFeed.remoteItems.length === 0 ? 'Add a catalog feed first' : undefined}
            onChange={e => dispatch({ type: 'SET_PUBLISHER_ROLE', payload: e.target.value })}
          >
            {role === null && (
              <option value="mixed" disabled>Mixed (the feeds state different roles)</option>
            )}
            {/* A set of roles, or an imported token, that is not one of the choices. */}
            {role && !PUBLISHER_ROLES.some(choice => choice.value === role) && (
              <option value={role} disabled>{role}</option>
            )}
            {PUBLISHER_ROLES.map(choice => (
              <option key={choice.value} value={choice.value}>{choice.label}</option>
            ))}
          </select>
        </div>
      )}

      {/* Search UI */}
      <div style={{ marginBottom: '20px' }}>
        <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
          <input
            ref={searchRef}
            type="text"
            className="form-input"
            aria-label="Search Podcast Index"
            placeholder="Search by name, ID, or podcastindex.org URL..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && !e.repeat && handleSearch()}
            style={{ flex: 1 }}
          />
          <button
            className="btn btn-primary"
            onClick={handleSearch}
            disabled={isSearching || !searchQuery.trim()}
          >
            {isSearching ? 'Searching...' : 'Search Directory'}
          </button>
        </div>

        <LiveStatus>
          {searchError && (
            <p style={{ color: 'var(--danger-color)', fontSize: '14px', marginBottom: '12px' }}>⚠ {searchError}</p>
          )}
          {addedTitle && <span className="spoken-only">{addedTitle} is added. </span>}
          {searchResults.length > 0 && (
            <span className="spoken-only">{searchResults.length} result{searchResults.length !== 1 ? 's' : ''}</span>
          )}
          {foundNothing && (
            <p style={{ color: 'var(--warning-color, #f59e0b)', fontSize: '14px', margin: '8px 0 12px' }}>
              ⚠ No feeds found in the Podcast Index.
            </p>
          )}
        </LiveStatus>

        {searchResults.length > 0 && (
          <div style={{
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            overflow: 'hidden',
            marginBottom: '16px'
          }}>
            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '8px 12px',
              backgroundColor: 'var(--surface-color)',
              borderBottom: '1px solid var(--border-color)'
            }}>
              <span style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
                {searchResults.length} result{searchResults.length !== 1 ? 's' : ''}
              </span>
              <button
                className="btn btn-icon"
                onClick={e => { setSearchResults([]); setSearchQuery(''); setJustAdded(null); focusAfterKey(e, searchRef.current); }}
                style={{ padding: '4px 8px', fontSize: '12px' }}
              >
                Close
              </button>
            </div>
            <div style={{ maxHeight: '250px', overflowY: 'auto' }}>
            {searchResults.map(result => {
              const platform = getPlatformHost(result.url);
              return (
              <div
                key={result.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  padding: '12px',
                  gap: '12px',
                  borderBottom: '1px solid var(--border-color)'
                }}
              >
                <img
                  src={result.image}
                  alt=""
                  style={{
                    width: '48px',
                    height: '48px',
                    borderRadius: '4px',
                    objectFit: 'contain',
                    backgroundColor: 'var(--surface-color)'
                  }}
                  onError={e => (e.target as HTMLImageElement).style.display = 'none'}
                />
                <div style={{ flex: 1 }}>
                  <span style={{ fontWeight: 500 }}>{result.title}</span>
                  {platform && (
                    <p style={{ color: 'var(--warning)', fontSize: '12px', marginTop: '4px' }}>
                      {platformRefusal(platform)}
                    </p>
                  )}
                </div>
                <button
                  className="btn btn-primary"
                  aria-label={platform ? undefined : `Add ${result.title}`}
                  onKeyDown={oncePerPress}
                  onClick={e => handleAddFromSearch(result, e)}
                  disabled={!!platform}
                  style={{ padding: '6px 16px', flexShrink: 0 }}
                >
                  {platform ? "Can't add" : 'Add'}
                </button>
              </div>
              );
            })}
            </div>
          </div>
        )}

        {hasSearched && searchResults.length === 0 && !searchError && (
          <div>
            <p style={{ color: 'var(--text-secondary)', fontSize: '13px', marginBottom: '8px' }}>
              If your feed isn't indexed yet, enter the URL to submit it:
            </p>
            <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
              <input
                type="url"
                className="form-input"
                aria-label="Feed URL to submit"
                aria-invalid={!!submitUrlError}
                aria-describedby="catalog-submit-status"
                placeholder="https://example.com/feed.xml"
                value={submitUrl}
                onChange={e => {
                  setSubmitUrl(normalizeFeedUrl(e.target.value));
                  setBypassVerify(false);
                  setSubmitResult(null);
                }}
                style={{ flex: 1, borderColor: submitUrlError ? 'var(--error, #ef4444)' : undefined }}
              />
              <button
                className="btn btn-secondary"
                onClick={handleSubmitToPI}
                disabled={isSubmitting || !submitUrl || !!submitUrlError}
              >
                {isSubmitting
                  ? 'Submitting...'
                  : bypassVerify ? 'Submit anyway' : 'Submit to Podcast Index'}
              </button>
            </div>
            <LiveStatus id="catalog-submit-status">
              {submitUrlError && (
                <p style={{ color: 'var(--error, #ef4444)', fontSize: '12px', marginBottom: '8px' }}>
                  ⚠ {submitUrlError}
                </p>
              )}
              {submitResult && (
                <p style={{
                  color: submitResult.success ? 'var(--success-color, #22c55e)' : 'var(--danger-color, #ef4444)',
                  fontSize: '12px'
                }}>
                  {submitResult.success ? '✓' : '⚠'} {submitResult.message}
                </p>
              )}
            </LiveStatus>
          </div>
        )}

        {/* My MSP Feeds Section */}
        {nostrState.isLoggedIn && (
          <div style={{ marginBottom: '16px' }}>
            <button
              ref={browseRef}
              className="btn btn-secondary"
              onKeyDown={oncePerPress}
              onClick={handleFetchMyFeeds}
              disabled={loadingMyFeeds}
              style={{ marginBottom: '12px' }}
            >
              {loadingMyFeeds ? 'Loading...' : '📂 Browse My MSP Feeds'}
            </button>

            <LiveStatus>
              {myFeedsError && (
                <p style={{ color: 'var(--danger-color)', fontSize: '14px', marginBottom: '12px' }}>⚠ {myFeedsError}</p>
              )}

              {showMyFeeds && myFeeds.length === 0 && !loadingMyFeeds && !myFeedsError && (
                <p style={{ color: 'var(--text-secondary)', fontSize: '14px', marginBottom: '12px' }}>
                  No MSP-hosted feeds found linked to your Nostr identity.
                </p>
              )}
            </LiveStatus>

            {myFeeds.length > 0 && (
              <div style={{
                border: '1px solid var(--border-color)',
                borderRadius: '8px',
                overflow: 'hidden',
                marginBottom: '16px'
              }}>
                <div style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '8px 12px',
                  backgroundColor: 'var(--surface-color)',
                  borderBottom: '1px solid var(--border-color)'
                }}>
                  <span style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
                    My MSP Feeds ({myFeeds.length})
                  </span>
                  <button
                    className="btn btn-icon"
                    onClick={e => { setMyFeeds([]); setShowMyFeeds(false); focusAfterKey(e, browseRef.current); }}
                    style={{ padding: '4px 8px', fontSize: '12px' }}
                  >
                    Close
                  </button>
                </div>
                <div style={{ maxHeight: '250px', overflowY: 'auto' }}>
                  {myFeeds.map(feed => {
                    const alreadyInCatalog = publisherFeed.remoteItems.some(item => item.feedGuid === feed.feedId);
                    return (
                      <div
                        key={feed.feedId}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          padding: '12px',
                          gap: '12px',
                          borderBottom: '1px solid var(--border-color)',
                          opacity: alreadyInCatalog ? 0.5 : 1
                        }}
                      >
                        <span style={{
                          fontSize: '20px',
                          width: '32px',
                          textAlign: 'center'
                        }}>
                          {feed.medium === 'video' ? '🎬' : '🎵'}
                        </span>
                        <div style={{ flex: 1 }}>
                          <span style={{ fontWeight: 500, display: 'block' }}>{feed.title || 'Untitled Feed'}</span>
                          {feed.author && (
                            <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{feed.author}</span>
                          )}
                        </div>
                        <span style={{
                          fontSize: '11px',
                          padding: '2px 8px',
                          borderRadius: '4px',
                          backgroundColor: feed.medium === 'video' ? 'rgba(139, 92, 246, 0.2)' : 'rgba(59, 130, 246, 0.2)',
                          color: feed.medium === 'video' ? 'var(--accent-secondary)' : 'var(--link-color)'
                        }}>
                          {feed.medium || 'music'}
                        </span>
                        <button
                          className="btn btn-primary"
                          aria-label={alreadyInCatalog ? undefined : `Add ${feed.title || 'Untitled Feed'}`}
                          onKeyDown={oncePerPress}
                          onClick={e => handleAddFromMyFeeds(feed, e)}
                          disabled={alreadyInCatalog}
                          style={{ padding: '6px 16px' }}
                        >
                          {alreadyInCatalog ? 'Added' : 'Add'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '8px' }}>
        <button
          className="btn btn-secondary"
          onClick={() => void linkBack.checkAll()}
          disabled={linkBack.checkingAll || publisherFeed.remoteItems.length === 0}
          title="Check whether each album's feed points back to this publisher feed"
        >
          {linkBack.checkingAll ? 'Checking…' : 'Check links back'}
        </button>
      </div>

      <div className="repeatable-list catalog-feed-list">
        {publisherFeed.remoteItems.map((item, index) => {
          const feedUrlError = item.feedUrl ? getFeedUrlError(item.feedUrl) : null;
          const platform = getPlatformHost(item.feedUrl);
          const linkStatus = platform ? undefined : linkBack.statusFor(item);
          return (
          // feedGuid is duplicate-guarded on add, so it's a stable identity for
          // reorderable items; index keys would leak DOM state (e.g. the
          // onError-hidden artwork img) across items on reorder
          <div key={item.feedGuid || `new-${index}`} className="repeatable-item" role="group" aria-label={`Catalog feed ${index + 1}`}>
            <div className="repeatable-item-content" style={{ display: 'flex', gap: '16px', alignItems: 'flex-start' }}>
              {/* Album Art Preview */}
              <div style={{ flexShrink: 0, position: 'relative' }}>
                {item.image ? (
                  <img
                    src={item.image}
                    alt={item.title || 'Feed artwork'}
                    style={{
                      width: '80px',
                      height: item.medium === 'video' ? '45px' : '80px',
                      borderRadius: '8px',
                      objectFit: 'contain',
                      backgroundColor: 'var(--surface-color)',
                      border: '1px solid var(--border-color)'
                    }}
                    onError={e => (e.target as HTMLImageElement).style.display = 'none'}
                  />
                ) : (
                  <button
                    onClick={() => handleRefreshArtwork(index)}
                    disabled={refreshingIndex === index || !item.feedGuid}
                    title="Fetch artwork from Podcast Index"
                    style={{
                      width: '80px',
                      height: item.medium === 'video' ? '45px' : '80px',
                      borderRadius: '8px',
                      backgroundColor: 'var(--surface-color)',
                      border: '1px solid var(--border-color)',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--text-secondary)',
                      fontSize: '12px',
                      cursor: item.feedGuid ? 'pointer' : 'default',
                      gap: '4px'
                    }}
                  >
                    {refreshingIndex === index ? (
                      <span>...</span>
                    ) : (
                      <>
                        <span style={{ fontSize: '20px' }}>&#128260;</span>
                        <span>Refresh</span>
                      </>
                    )}
                  </button>
                )}
              </div>
              {/* Form Fields: below the artwork when there's no room beside it (CatalogFeedsSection.css) */}
              <div className="catalog-feed-fields">
                <div className="form-grid">
                  <div className="form-group" style={{ width: '80px' }}>
                    <FieldLabel htmlFor={`catalog-${index}-order`}>Order</FieldLabel>
                    <input
                      id={`catalog-${index}-order`}
                      type="number"
                      className="form-input"
                      min="1"
                      value={index + 1}
                      onChange={e => {
                        const newIndex = parseInt(e.target.value) - 1;
                        if (!isNaN(newIndex) && newIndex >= 0 && newIndex < publisherFeed.remoteItems.length && newIndex !== index) {
                          dispatch({ type: 'REORDER_REMOTE_ITEMS', payload: { fromIndex: index, toIndex: newIndex } });
                        }
                      }}
                      style={{ textAlign: 'center' }}
                    />
                  </div>
                  <div className="form-group" style={{ flex: 1 }}>
                    <FieldLabel htmlFor={`catalog-${index}-title`} info={PUBLISHER_FIELD_INFO.remoteItemTitle}>Display Title</FieldLabel>
                    <input
                      id={`catalog-${index}-title`}
                      type="text"
                      className="form-input"
                      value={item.title || ''}
                      disabled
                      style={{ backgroundColor: 'var(--bg-secondary)', cursor: 'default', opacity: 1 }}
                    />
                  </div>
                  <div className="form-group">
                    <FieldLabel htmlFor={`catalog-${index}-feedGuid`} info={PUBLISHER_FIELD_INFO.remoteItemFeedGuid}>Feed GUID <span className="required" aria-hidden="true">*</span></FieldLabel>
                    {/* Locked once a lookup filled the row (it has a title). A row from
                        "+ Add Feed" has none, so its GUID and URL can be typed (#181). */}
                    <input
                      id={`catalog-${index}-feedGuid`}
                      aria-required="true"
                      type="text"
                      className="form-input"
                      value={item.feedGuid || ''}
                      disabled={!!item.title}
                      onChange={e => dispatch({
                        type: 'UPDATE_REMOTE_ITEM',
                        payload: { index, item: { ...item, feedGuid: e.target.value.trim() } }
                      })}
                      style={item.title ? { backgroundColor: 'var(--bg-secondary)', cursor: 'default', opacity: 1 } : undefined}
                    />
                  </div>
                  <div className="form-group">
                    <FieldLabel htmlFor={`catalog-${index}-feedUrl`} info={PUBLISHER_FIELD_INFO.remoteItemFeedUrl}>Feed URL</FieldLabel>
                    <input
                      id={`catalog-${index}-feedUrl`}
                      aria-invalid={!!feedUrlError}
                      aria-describedby={`catalog-${index}-feedUrl-status`}
                      type="url"
                      className="form-input"
                      value={item.feedUrl || ''}
                      disabled={!!item.title}
                      onChange={e => dispatch({
                        type: 'UPDATE_REMOTE_ITEM',
                        payload: { index, item: { ...item, feedUrl: normalizeFeedUrl(e.target.value) } }
                      })}
                      style={{
                        ...(item.title ? { backgroundColor: 'var(--bg-secondary)', cursor: 'default', opacity: 1 } : {}),
                        borderColor: feedUrlError ? 'var(--error, #ef4444)' : undefined
                      }}
                    />
                    <LiveStatus id={`catalog-${index}-feedUrl-status`}>
                      {feedUrlError && (
                        <p style={{ color: 'var(--error, #ef4444)', fontSize: '12px', marginTop: '4px' }}>
                          ⚠ This feed's URL (as registered in Podcast Index) has a problem: {feedUrlError} Some apps may fail to fetch it — consider re-hosting the feed at a clean URL and re-submitting.
                        </p>
                      )}
                      {platform && (
                        <p style={{ color: 'var(--warning)', fontSize: '12px', marginTop: '4px' }}>
                          ⚠ {platformWarning(platform)}
                        </p>
                      )}
                      {linkStatus === 'checking' && (
                        <p style={{ color: 'var(--text-secondary)', fontSize: '12px', marginTop: '4px' }}>Checking…</p>
                      )}
                      {linkStatus && linkStatus !== 'checking' && (
                        <p style={{
                          color: linkStatus.status === 'linked' ? 'var(--text-secondary)' : 'var(--warning)',
                          fontSize: '12px',
                          marginTop: '4px'
                        }}>
                          {linkStatus.status === 'linked' ? '✓ ' : '⚠ '}{linkBackMessage(linkStatus, isMspHosted(item.feedUrl ?? ''), showBeta)}
                        </p>
                      )}
                    </LiveStatus>
                  </div>
                  <div className="form-group" style={{ width: '140px' }}>
                    <FieldLabel htmlFor={`catalog-${index}-medium`} info={PUBLISHER_FIELD_INFO.remoteItemMedium}>Medium</FieldLabel>
                    <select
                      id={`catalog-${index}-medium`}
                      className="form-input"
                      value={item.medium || ''}
                      onChange={e => dispatch({
                        type: 'UPDATE_REMOTE_ITEM',
                        payload: { index, item: { ...item, medium: e.target.value || undefined } }
                      })}
                    >
                      {[...new Set([...CATALOG_MEDIUMS, item.medium || ''])].map(m => (
                        <option key={m} value={m}>{m || 'Not stated'}</option>
                      ))}
                    </select>
                  </div>
                  {/* The roles of this one link (podcast-namespace PR #793). Beta, and
                      shown when the feed already states one, as the toggle below. */}
                  {(showBeta || item.rel) && (
                    <RolePicker
                      rel={item.rel}
                      info={PUBLISHER_FIELD_INFO.itemRole}
                      onChange={rel => dispatch({ type: 'UPDATE_REMOTE_ITEM', payload: { index, item: withRole(item, rel) } })}
                    />
                  )}
                  {/* Shown when the catalog already has a recommendation, so turning the
                      beta toggle off can never hide one that will be written. */}
                  {(showBeta || item.pinned) && (
                    <div className="form-group beta-field">
                      <Toggle
                        checked={!!item.pinned}
                        onChange={val => dispatch({
                          type: 'UPDATE_REMOTE_ITEM',
                          payload: { index, item: { ...item, pinned: val } }
                        })}
                        label={<>Recommended first listen <BetaTag /></>}
                        labelSuffix={<InfoIcon text={PUBLISHER_FIELD_INFO.remoteItemPinned} />}
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
            <div className="repeatable-item-actions">
              <button
                className="btn btn-icon btn-danger"
                aria-label={`Remove catalog feed ${index + 1}`}
                onClick={() => dispatch({ type: 'REMOVE_REMOTE_ITEM', payload: index })}
              >
                &#10005;
              </button>
            </div>
          </div>
          );
        })}
        <button
          className="add-item-btn"
          onClick={() => dispatch({ type: 'ADD_REMOTE_ITEM', payload: { ...createEmptyRemoteItem(), medium: 'music' } })}
        >
          + Add Feed
        </button>
      </div>
    </Section>
  );
}
