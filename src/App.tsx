// MSP 2.0 - Music Side Project Studio
import { useState, useEffect, useRef } from 'react';
import { FeedProvider, useFeed } from './store/feedStore.tsx';
import type { FeedType } from './store/feedStore.tsx';
import { NostrProvider, useNostr } from './store/nostrStore.tsx';
import { ThemeProvider, useTheme } from './store/themeStore.tsx';
import { ExperimentalProvider, useExperimental } from './store/experimentalStore.tsx';
import { parseRssFeed, isPublisherFeed, isVideoFeed, parsePublisherRssFeed } from './utils/xmlParser';
import { createEmptyAlbum, createEmptyPublisherFeed, createEmptyVideoAlbum } from './types/feed';
import { pendingHostedStorage, hostedFeedStorage } from './utils/storage';
import { generateTestAlbum } from './utils/testData';
import { regenerateAlbumGuids, withoutIdentityPassthrough } from './utils/regenerateGuids';
import { fileNameOfFile, fileNameOfUrl } from './utils/downloadName';
import { listingFlags } from './utils/listing';
import { resolveMediaSize, hhmmssToSeconds } from './utils/audioUtils';
import { tracksToMeasure } from './utils/enclosureSize';
import { LINK_CHECK_CONCURRENCY } from './utils/linkCheck';
import { describeImportError, inspectFeedXml } from './utils/feedInspect';
import { forOpenFeed } from './utils/forOpenFeed';
import { NostrLoginButton } from './components/NostrLoginButton';
import { ImportModal } from './components/modals/ImportModal';
import { SaveModal } from './components/modals/SaveModal';
import { PreviewModal } from './components/modals/PreviewModal';
import { PodpingModal } from './components/modals/PodpingModal';
import { InfoModal } from './components/modals/InfoModal';
import { NostrConnectModal } from './components/modals/NostrConnectModal';
import { NewFeedChoiceModal } from './components/modals/NewFeedChoiceModal';
import { WelcomeModal } from './components/modals/WelcomeModal';
import { TUTORIAL_VIDEO_URL } from './data/tutorial';
import { BetaBanner } from './components/BetaBanner';
import { FeedUpdatesBanner } from './components/FeedUpdatesBanner';
import { Editor } from './components/Editor/Editor';
import { PublisherEditor } from './components/Editor/PublisherEditor';
import { AdminPage } from './components/admin/AdminPage';
import { VerifyMagicLink } from './pages/VerifyMagicLink';
import { WhatsNewPage } from './pages/WhatsNewPage';
import { ChartsPage } from './pages/ChartsPage';
import type { Album, Track } from './types/feed';
// The 40px header logo. Points at the 192px file in public/ rather than importing
// assets/msp-logo.png, which is a 1024x1024 PNG weighing 1,810,143 bytes — the
// same file public/ already serves as the favicon, so importing it shipped a
// second byte-identical copy through the bundle and a first visit pulled ~3.6 MB
// of logo against ~180 kB of compressed JS, all to paint a 40px image.
//
// assets/msp-logo.png is deliberately left in the repo: the Desktop App is a fork
// with its own App.tsx, and deleting an asset upstream breaks its build when the
// sync PR lands (see the fork-divergence note in CLAUDE.md).
const mspLogo = '/msp-logo-192.png';
import { PodcastIndexIcon } from './components/PodcastIndexIcon';
import './App.css';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Well-formed enough to spend a Podcast Index lookup on. */
function isLookupGuid(guid: string | undefined): guid is string {
  return !!guid && UUID_RE.test(guid);
}

/**
 * The Podcast Index id cached alongside a hosted feed's credentials at save time,
 * or null. Synchronous (localStorage), so callers can read it during render.
 */
function cachedPiFeedId(rawGuid: string | undefined): number | null {
  const guid = rawGuid?.trim();
  if (!isLookupGuid(guid)) return null;
  const cachedId = hostedFeedStorage.load(guid)?.podcastIndexId;
  return typeof cachedId === 'number' ? cachedId : null;
}

// Main App Content (needs access to context)
function AppContent() {
  const { state, dispatch } = useFeed();
  const { theme, toggleTheme } = useTheme();
  const { showExperimental, toggleExperimental, showBeta, toggleBeta } = useExperimental();
  const [showImportModal, setShowImportModal] = useState(false);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [showPodpingModal, setShowPodpingModal] = useState(false);
  const [showInfoModal, setShowInfoModal] = useState(false);
  const [showNostrConnectModal, setShowNostrConnectModal] = useState(false);
  const [showNewFeedChoiceModal, setShowNewFeedChoiceModal] = useState(false);
  const [pendingNewFeedType, setPendingNewFeedType] = useState<FeedType>('album');
  const [isTemplateMode, setIsTemplateMode] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const dropdownTriggerRef = useRef<HTMLButtonElement>(null);
  const { state: nostrState, logout: nostrLogout } = useNostr();

  // Podcast Index page id for the current feed — populated only when the feed is
  // actually in the index, so the toolbar button can show live vs not-yet-indexed.
  const [piFeedId, setPiFeedId] = useState<number | null>(null);
  const currentFeedGuid =
    state.feedType === 'publisher' ? state.publisherFeed?.podcastGuid
    : state.feedType === 'video' ? state.videoFeed?.podcastGuid
    : state.album?.podcastGuid;

  // Re-seed the id during render rather than inside the effect below. Both halves
  // are synchronous — clearing the previous feed's id, and reading the cached one
  // out of localStorage — and doing them in an effect paints the *previous* feed's
  // Podcast Index page for a frame after a switch. This is React's documented
  // pattern for adjusting state when a prop changes.
  const [piGuid, setPiGuid] = useState(currentFeedGuid);
  if (piGuid !== currentFeedGuid) {
    setPiGuid(currentFeedGuid);
    setPiFeedId(cachedPiFeedId(currentFeedGuid));
  }

  // The Save modal's answer can come after another feed was opened.
  const [podcastIndexIds] = useState(() => forOpenFeed<number>(setPiFeedId));
  useEffect(() => podcastIndexIds.opened(currentFeedGuid), [podcastIndexIds, currentFeedGuid]);

  useEffect(() => {
    const guid = currentFeedGuid?.trim();
    // Only look up well-formed GUIDs (avoids junk queries on empty/new feeds).
    if (!isLookupGuid(guid)) return;

    // For MSP-hosted feeds we already know the id and the render-time seed above
    // has already applied it — PI's search only knows a feed's podcastGuid AFTER
    // it crawls the feed, so a freshly registered feed is invisible to the lookup
    // below for hours.
    if (cachedPiFeedId(currentFeedGuid) !== null) return;

    let cancelled = false;
    fetch(`/api/pisearch?q=${encodeURIComponent(guid)}`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        const id = data?.feeds?.[0]?.id;
        if (!cancelled && typeof id === 'number') setPiFeedId(id);
      })
      .catch(() => { /* offline / lookup failed — leave button in not-indexed state */ });
    return () => { cancelled = true; };
  }, [currentFeedGuid]);

  // Bumped by the Save modal when a save leaves the feed not yet indexed.
  const [piWatch, setPiWatch] = useState(0);

  // PI crawls asynchronously, and the Save modal's own poll dies with the modal — so a
  // feed that lands a minute after the user clicks Done would leave this button dark
  // until a page refresh. Pick the watch back up once the modal is out of the way
  // (skipped while it's open, since its poll is already covering the same ground).
  useEffect(() => {
    if (!piWatch || piFeedId || showSaveModal) return;
    const guid = currentFeedGuid?.trim();
    if (!guid) return;
    let cancelled = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      attempts += 1;
      try {
        const response = await fetch(`/api/pisearch?q=${encodeURIComponent(guid)}`);
        const data = response.ok ? await response.json() : null;
        const id = data?.feeds?.[0]?.id;
        if (cancelled) return;
        if (typeof id === 'number') {
          setPiFeedId(id);
          const info = hostedFeedStorage.load(guid);
          if (info) hostedFeedStorage.save(guid, { ...info, podcastIndexId: id });
          return;
        }
      } catch { /* offline — fall through and retry */ }
      if (cancelled || attempts >= 12) return;
      timer = setTimeout(poll, 15000);
    };
    timer = setTimeout(poll, 5000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [piWatch, piFeedId, showSaveModal, currentFeedGuid]);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // A feed just opened can lack a file size (the parser drops `0` and generator
  // placeholders like MSP's old literal `33`) or carry one that MSP guessed when it
  // was made. Measure those files in the background, a few at a time, so the feed is
  // publishable without hand-typing byte counts and a wrong size gets corrected.
  const measureOpenedSizes = (tracks: Track[]) => {
    const queue = tracksToMeasure(tracks);
    const worker = async () => {
      for (let track = queue.shift(); track; track = queue.shift()) {
        const { id: trackId, enclosureUrl: url } = track;
        // A guess never replaces a size the feed states (withEnclosureMeasured).
        const size = await resolveMediaSize(url, hhmmssToSeconds(track.duration));
        dispatch({ type: 'SET_TRACK_MEASURED', payload: { trackId, url, size } });
      }
    };
    for (let i = 0; i < LINK_CHECK_CONCURRENCY; i++) void worker();
  };

  // regenerateGuids: used by the template/"duplicate this feed" flow so a new feed
  // gets fresh feed + per-track GUIDs instead of inheriting the source's identities.
  const handleImport = (xml: string, sourceUrl?: string, fileName?: string, regenerateGuids = false) => {
    // The name this feed's own file has on its server, proposed again for a
    // download. A template is a new feed, so it takes its name from its title.
    const sourceFileName = regenerateGuids ? undefined
      : fileName ? fileNameOfFile(fileName)
      : sourceUrl ? fileNameOfUrl(sourceUrl)
      : undefined;
    // Open the Feed check on the feed just swapped in, with what the source XML
    // says. Dispatched after SET_*, so findings bind to the new feed's tracks.
    // A template gets new GUIDs, so it is not the feed that owns the source's.
    const openFeedCheck = () => {
      if (!regenerateGuids) dispatch({ type: 'CLAIM_TRACK_GUIDS' });
      dispatch({ type: 'OPEN_FEED_CHECK', payload: { sourceFindings: inspectFeedXml(xml) } });
    };
    try {
      // Check if this is a publisher feed
      if (isPublisherFeed(xml)) {
        const publisherFeed = parsePublisherRssFeed(xml);
        // Attach source URL if provided (for auto-populating Publisher Feed URL field).
        // The parser may already have set it from the feed's own <atom:link rel="self">;
        // an explicit import URL is the better answer, so it wins.
        if (sourceUrl) {
          publisherFeed.sourceUrl = sourceUrl;
        }
        // Only the feed GUID is renewed for templates — remoteItems reference real
        // external feeds and must keep their feedGuids. A template is a new feed, so
        // it must not inherit the source feed's URL, self link, verification tags or
        // listing either (it starts Listed, as regenerateAlbumGuids does), nor
        // its places (<podcast:location>), which say where its artist is based.
        if (regenerateGuids) {
          publisherFeed.podcastGuid = crypto.randomUUID();
          publisherFeed.locations = [];
          delete publisherFeed.sourceUrl;
          publisherFeed.unknownChannelElements = withoutIdentityPassthrough(publisherFeed.unknownChannelElements);
          Object.assign(publisherFeed, listingFlags('listed'));
        }
        publisherFeed.sourceFileName = sourceFileName;
        dispatch({ type: 'SET_PUBLISHER_FEED', payload: publisherFeed });
        openFeedCheck();
        return;
      }

      // Check if this is a video feed
      if (isVideoFeed(xml)) {
        const videoFeed = parseRssFeed(xml);
        videoFeed.sourceFileName = sourceFileName;
        dispatch({ type: 'SET_VIDEO_FEED', payload: regenerateGuids ? regenerateAlbumGuids(videoFeed) : videoFeed });
        openFeedCheck();
        measureOpenedSizes(videoFeed.tracks);
        return;
      }

      // Parse as regular album feed
      const album = parseRssFeed(xml);
      album.sourceFileName = sourceFileName;

      // Warn if not a music feed
      if (album.medium !== 'music') {
        const mediumMsg = album.medium
          ? `This feed has medium "${album.medium}" which is not a music feed.`
          : `This feed has no medium tag specified.`;
        const proceed = confirm(
          `${mediumMsg} MSP 2.0 is designed for music feeds. Continue anyway?`
        );
        if (!proceed) return;
        album.medium = 'music';
      }

      dispatch({ type: 'SET_ALBUM', payload: regenerateGuids ? regenerateAlbumGuids(album) : album });
      openFeedCheck();
      measureOpenedSizes(album.tracks);
    } catch (err) {
      // Thrown, not alert()ed: every caller (ImportModal's handlers, SaveModal's
      // Import & Restore) already catches and shows the message inline, and an
      // alert followed by the modal closing threw away the XML the user pasted.
      throw new Error(describeImportError(xml, err));
    }
  };

  const handleLoadAlbum = (album: Album, hasFeedGuid = false) => {
    // Clear stale hosted credentials - Nostr/music imports don't use pending hosted storage
    pendingHostedStorage.clear();
    dispatch({ type: 'SET_ALBUM', payload: album });
    // Nostr Music events carry no feed GUID: MSP makes one up on each load, and a
    // feed under a made-up GUID must not own the tracks.
    if (hasFeedGuid) dispatch({ type: 'CLAIM_TRACK_GUIDS' });
    // No source XML on the Nostr paths, so only the live checks and links.
    dispatch({ type: 'OPEN_FEED_CHECK' });
    measureOpenedSizes(album.tracks);
  };

  const handleNew = (feedType: FeedType = 'album') => {
    setPendingNewFeedType(feedType);
    setShowNewFeedChoiceModal(true);
  };

  const handleStartBlank = () => {
    // Clear any stale hosted import credentials so they don't
    // accidentally overwrite a previously imported feed's content
    pendingHostedStorage.clear();
    if (pendingNewFeedType === 'publisher') {
      dispatch({ type: 'SET_PUBLISHER_FEED', payload: createEmptyPublisherFeed() });
    } else if (pendingNewFeedType === 'video') {
      dispatch({ type: 'SET_VIDEO_FEED', payload: createEmptyVideoAlbum() });
    } else {
      dispatch({ type: 'SET_ALBUM', payload: createEmptyAlbum() });
    }
    setShowNewFeedChoiceModal(false);
  };

  const handleUseTemplate = () => {
    setShowNewFeedChoiceModal(false);
    setIsTemplateMode(true);
    setShowImportModal(true);
  };

  const handleTemplateImport = (xml: string) => {
    // Import without sourceUrl so hosted link isn't set; regenerate feed + track
    // GUIDs so the template doesn't clone the source feed's track identities.
    handleImport(xml, undefined, undefined, true);
    pendingHostedStorage.clear();
  };

  const handleTemplateLoadAlbum = (album: Album) => {
    pendingHostedStorage.clear();
    dispatch({ type: 'SET_ALBUM', payload: regenerateAlbumGuids(album) });
    dispatch({ type: 'OPEN_FEED_CHECK' });
    measureOpenedSizes(album.tracks);
  };

  const handleSwitchFeedType = (feedType: FeedType) => {
    dispatch({ type: 'SET_FEED_TYPE', payload: feedType });
    // If switching to video and no video feed exists, create one
    if (feedType === 'video' && !state.videoFeed) {
      dispatch({ type: 'CREATE_NEW_VIDEO_FEED' });
    }
    // If switching to publisher and no publisher feed exists, create one
    if (feedType === 'publisher' && !state.publisherFeed) {
      dispatch({ type: 'CREATE_NEW_PUBLISHER_FEED' });
    }
  };

  return (
    <>
      <div className="app">
        <header className="header">
          <div className="header-left">
            <div className="header-title">
              <img src={mspLogo} alt="MSP Logo" className="header-logo" />
              <h1><span className="title-short">MSP 2.0</span><span className="title-full"> - Music Side Project Studio</span></h1>
            </div>
            {/* Feed Type Dropdown */}
            <select
              className="feed-type-select"
              aria-label="Feed type"
              value={state.feedType}
              onChange={(e) => handleSwitchFeedType(e.target.value as FeedType)}
            >
              <option value="album">Album</option>
              <option value="video">Video</option>
              <option value="publisher">Publisher</option>
            </select>
          </div>
          <div className="header-actions">
            <NostrLoginButton />
            <div
              className="header-dropdown"
              ref={dropdownRef}
              onKeyDown={e => {
                if (e.key !== 'Escape' || !showDropdown) return;
                setShowDropdown(false);
                dropdownTriggerRef.current?.focus();
              }}
              onBlur={e => {
                if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setShowDropdown(false);
              }}
            >
              <button
                ref={dropdownTriggerRef}
                className="btn btn-secondary btn-small dropdown-trigger"
                onClick={() => setShowDropdown(!showDropdown)}
                aria-expanded={showDropdown}
                aria-label="Menu"
              >
                ☰
              </button>
              {showDropdown && (
                // Each item closes the menu. The focus goes back to its button, so that
                // a dialog that the item opened can return it there too.
                <div className="dropdown-menu" onClick={() => dropdownTriggerRef.current?.focus()}>
                  <button
                    className="dropdown-item"
                    onClick={() => { setShowInfoModal(true); setShowDropdown(false); }}
                  >
                    ℹ️ Info
                  </button>
                  {/* In its own tab, so the editor keeps a feed that is not saved yet.
                      rel="opener" lets the page close that tab again (WhatsNewPage.tsx). */}
                  <a
                    className="dropdown-item"
                    href="/whats-new"
                    target="_blank"
                    rel="opener"
                    onClick={() => setShowDropdown(false)}
                  >
                    ✨ What's New
                  </a>
                  <a
                    className="dropdown-item"
                    href={TUTORIAL_VIDEO_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setShowDropdown(false)}
                  >
                    🎬 MSP 2.0 Tutorial
                  </a>
                  <a
                    className="dropdown-item"
                    href="https://podtards.com/bae35f5f42e952ff9e3f9fa0fc4c6c0de179cce6a6e08dd1f4cc19d9b2120dfe.mp4"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setShowDropdown(false)}
                  >
                    🎬 Overview Video
                  </a>
                  <a
                    className="dropdown-item"
                    href="https://podtards.com/579676ff386928d3eb1275ead3d11be25200707dccc20f40ad95c3192f5faf0c.mp4"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setShowDropdown(false)}
                  >
                    🎬 Publisher Overview
                  </a>
                  <button
                    className="dropdown-item"
                    onClick={() => { toggleTheme(); setShowDropdown(false); }}
                  >
                    {theme === 'dark' ? '☀️' : '🌙'} Switch to {theme === 'dark' ? 'Light' : 'Dark'} Mode
                  </button>
                  {/* Local dev only — gated on import.meta.env.DEV so the experimental
                      toggle is tree-shaken out of production builds */}
                  {import.meta.env.DEV && (
                    <button
                      className="dropdown-item"
                      onClick={() => { toggleExperimental(); setShowDropdown(false); }}
                    >
                      🧪 {showExperimental ? 'Hide' : 'Show'} Experimental Features
                    </button>
                  )}
                  {/* Beta features ship to production; users opt in here. */}
                  <button
                    className="dropdown-item"
                    title="Turn on editor features still in testing, marked 🧪"
                    onClick={() => { toggleBeta(); setShowDropdown(false); }}
                  >
                    🧪 {showBeta ? 'Hide' : 'Show'} Beta Features
                  </button>
                  <div className="dropdown-divider" />
                  {nostrState.isLoggedIn ? (
                    <button
                      className="dropdown-item"
                      onClick={() => { nostrLogout(); setShowDropdown(false); }}
                    >
                      🚪 Sign Out (nostr)
                    </button>
                  ) : (
                    <button
                      className="dropdown-item"
                      onClick={() => { setShowNostrConnectModal(true); setShowDropdown(false); }}
                    >
                      🔑 Sign In (nostr)
                    </button>
                  )}
                  {/* Local dev only — gated on import.meta.env.DEV so it is tree-shaken out of production builds */}
                  {import.meta.env.DEV && (
                    <>
                      <div className="dropdown-divider" />
                      <button
                        className="dropdown-item"
                        onClick={() => {
                          dispatch({ type: 'SET_ALBUM', payload: generateTestAlbum() });
                          setShowDropdown(false);
                        }}
                      >
                        🧪 Load Test Data
                      </button>
                    </>
                  )}
                  <div className="dropdown-divider" />
                  <div className="dropdown-version">v{__APP_VERSION__}</div>
                </div>
              )}
            </div>
          </div>
        </header>
        <BetaBanner />
        <FeedUpdatesBanner />
        {state.feedType === 'publisher' ? <PublisherEditor /> : <Editor key={`${state.feedType}-${state.album?.podcastGuid}-${state.videoFeed?.podcastGuid}`} />}
        <div className="bottom-toolbar">
          <button
            className="bottom-toolbar-btn"
            onClick={() => handleNew(state.feedType)}
            title={`New ${state.feedType === 'publisher' ? 'Publisher' : state.feedType === 'video' ? 'Video Feed' : 'Album'}`}
          >
            <span className="bottom-toolbar-icon" aria-hidden="true">📂</span>
            <span className="bottom-toolbar-label">New</span>
          </button>
          <button
            className="bottom-toolbar-btn"
            onClick={() => setShowImportModal(true)}
            title="Import"
          >
            <span className="bottom-toolbar-icon" aria-hidden="true">📥</span>
            <span className="bottom-toolbar-label">Import</span>
          </button>
          <button
            className="bottom-toolbar-btn"
            onClick={() => setShowSaveModal(true)}
            title="Save"
          >
            <span className="bottom-toolbar-icon" aria-hidden="true">💾</span>
            <span className="bottom-toolbar-label">Save</span>
          </button>
          <button
            className="bottom-toolbar-btn"
            onClick={() => setShowPodpingModal(true)}
            title="Send Podping"
          >
            <span className="bottom-toolbar-icon" aria-hidden="true">📡</span>
            <span className="bottom-toolbar-label">Podping</span>
          </button>
          <button
            className="bottom-toolbar-btn"
            onClick={() => setShowPreviewModal(true)}
            title="View Feed"
          >
            <span className="bottom-toolbar-icon" aria-hidden="true">👁️</span>
            <span className="bottom-toolbar-label">View Feed</span>
          </button>
          <button
            className="bottom-toolbar-btn"
            onClick={() => piFeedId && window.open(`https://podcastindex.org/podcast/${piFeedId}`, '_blank', 'noopener,noreferrer')}
            disabled={!piFeedId}
            title={piFeedId ? 'View this feed on Podcast Index' : "This feed isn't in Podcast Index yet"}
            style={{
              opacity: piFeedId ? 1 : 0.4,
              cursor: piFeedId ? 'pointer' : 'default',
              color: piFeedId ? 'var(--success, #10b981)' : undefined,
            }}
          >
            <PodcastIndexIcon className="bottom-toolbar-icon-img" />
            <span className="bottom-toolbar-label">Podcast Index</span>
          </button>
        </div>
      </div>

      {showImportModal && (
        <ImportModal
          onClose={() => { setShowImportModal(false); setIsTemplateMode(false); }}
          onImport={isTemplateMode ? handleTemplateImport : handleImport}
          onLoadAlbum={isTemplateMode ? handleTemplateLoadAlbum : handleLoadAlbum}
          isLoggedIn={nostrState.isLoggedIn}
          templateMode={isTemplateMode}
        />
      )}

      {showSaveModal && (
        <SaveModal
          onClose={() => setShowSaveModal(false)}
          album={state.feedType === 'video' && state.videoFeed ? state.videoFeed : state.album}
          publisherFeed={state.publisherFeed}
          feedType={state.feedType}
          isDirty={state.isDirty}
          isLoggedIn={nostrState.isLoggedIn}
          onImport={handleImport}
          onPodcastIndexId={podcastIndexIds.answer}
          onPodcastIndexPending={() => setPiWatch(n => n + 1)}
        />
      )}

      {showPreviewModal && (
        <PreviewModal
          onClose={() => setShowPreviewModal(false)}
          album={state.feedType === 'video' && state.videoFeed ? state.videoFeed : state.album}
          publisherFeed={state.publisherFeed}
          feedType={state.feedType}
        />
      )}

      {showPodpingModal && (
        <PodpingModal
          onClose={() => setShowPodpingModal(false)}
          feedGuid={
            state.feedType === 'publisher' && state.publisherFeed
              ? state.publisherFeed.podcastGuid
              : state.feedType === 'video' && state.videoFeed
                ? state.videoFeed.podcastGuid
                : state.album.podcastGuid
          }
          medium={
            state.feedType === 'publisher' && state.publisherFeed
              ? state.publisherFeed.medium
              : state.feedType === 'video' && state.videoFeed
                ? state.videoFeed.medium
                : state.album.medium
          }
        />
      )}

      {showInfoModal && (
        <InfoModal onClose={() => setShowInfoModal(false)} />
      )}

      {showNostrConnectModal && (
        <NostrConnectModal onClose={() => setShowNostrConnectModal(false)} />
      )}

      <NewFeedChoiceModal
        isOpen={showNewFeedChoiceModal}
        feedType={pendingNewFeedType}
        onStartBlank={handleStartBlank}
        onUseTemplate={handleUseTemplate}
        onCancel={() => setShowNewFeedChoiceModal(false)}
      />

      <WelcomeModal />
    </>
  );
}

// Main App
function App() {
  const isAdminRoute = window.location.pathname === '/admin';
  const isChartsRoute = window.location.pathname === '/charts';
  const isVerifyRoute = window.location.pathname === '/auth/verify';
  const isWhatsNewRoute = window.location.pathname === '/whats-new';

  if (isVerifyRoute) {
    return (
      <ThemeProvider>
        <VerifyMagicLink />
      </ThemeProvider>
    );
  }

  if (isWhatsNewRoute) {
    return (
      <ThemeProvider>
        <WhatsNewPage />
      </ThemeProvider>
    );
  }

  if (isChartsRoute) {
    // Admin-only for now, so it needs the Nostr session exactly as /admin does.
    return (
      <ThemeProvider>
        <ExperimentalProvider>
          <NostrProvider>
            <ChartsPage />
          </NostrProvider>
        </ExperimentalProvider>
      </ThemeProvider>
    );
  }

  if (isAdminRoute) {
    return (
      <ThemeProvider>
        <ExperimentalProvider>
          <NostrProvider>
            <AdminPage />
          </NostrProvider>
        </ExperimentalProvider>
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider>
      <ExperimentalProvider>
        <NostrProvider>
          <FeedProvider>
            <AppContent />
          </FeedProvider>
        </NostrProvider>
      </ExperimentalProvider>
    </ThemeProvider>
  );
}

export default App;
