// MSP 2.0 - Music Side Project Studio
import { useState, useEffect, useRef } from 'react';
import { FeedProvider, useFeed, activeLocalFile } from './store/feedStore.tsx';
import type { FeedType } from './store/feedStore.tsx';
import { NostrProvider, useNostr } from './store/nostrStore.tsx';
import { ThemeProvider, useTheme } from './store/themeStore.tsx';
import { ExperimentalProvider, useExperimental } from './store/experimentalStore.tsx';
import { parseRssFeed, isPublisherFeed, isVideoFeed, parsePublisherRssFeed } from './utils/xmlParser';
import { createEmptyAlbum, createEmptyPublisherFeed, createEmptyVideoAlbum } from './types/feed';
import { pendingHostedStorage } from './utils/storage';
import { generateTestAlbum } from './utils/testData';
import { fileNameOfFile, fileNameOfUrl } from './utils/downloadName';
import { resolveMediaSize, hhmmssToSeconds } from './utils/audioUtils';
import { tracksToMeasure } from './utils/enclosureSize';
import { LINK_CHECK_CONCURRENCY } from './utils/linkCheck';
import { NostrLoginButton } from './components/NostrLoginButton';
import { ImportModal } from './components/modals/ImportModal';
import { SaveModal } from './components/modals/SaveModal';
import { PreviewModal } from './components/modals/PreviewModal';
import { PodpingModal } from './components/modals/PodpingModal';
import { InfoModal } from './components/modals/InfoModal';
import { NostrConnectModal } from './components/modals/NostrConnectModal';
import { ConfirmModal } from './components/modals/ConfirmModal';
import { UpdateModal } from './components/modals/UpdateModal';
import { KeyStorageModal } from './components/modals/KeyStorageModal';
import { Editor } from './components/Editor/Editor';
import { checkForUpdate, isTauri, getAppVersion } from './utils/updater';
import type { UpdateInfo } from './utils/updater';
import { PublisherEditor } from './components/Editor/PublisherEditor';
import { AdminPage } from './components/admin/AdminPage';
import { openUrl } from './utils/openUrl';
import type { Album, PublisherFeed, Track } from './types/feed';
import {
  tryAutoUnlockStoredKey,
  checkStoredKey,
  type StoredKeyInfo,
  type NostrProfile,
} from './utils/tauriNostr';
import { FeedSidebar } from './components/FeedSidebar';
import { BetaBanner } from './components/BetaBanner';
import { hasLocalStorage, type OpenedLocalFeed } from './utils/localFeedStorage';
// The 40px header logo. Points at the 192px file in public/ rather than importing
// assets/msp-logo.png, which is a 1024x1024 PNG weighing ~1.8 MB — the same file
// public/ already serves as the favicon, so importing it shipped a second
// byte-identical copy through the bundle to paint a 40px image.
const mspLogo = '/msp-logo-192.png';
import './App.css';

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
  const [showSwitchAccountModal, setShowSwitchAccountModal] = useState(false);
  const [switchStoredKeyInfo, setSwitchStoredKeyInfo] = useState<StoredKeyInfo | undefined>(undefined);
  const [switchFromPubkey, setSwitchFromPubkey] = useState<string | null>(null);
  const [showConfirmNewModal, setShowConfirmNewModal] = useState(false);
  const [pendingNewFeedType, setPendingNewFeedType] = useState<FeedType>('album');
  const [showDropdown, setShowDropdown] = useState(false);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const dropdownTriggerRef = useRef<HTMLButtonElement>(null);
  const { state: nostrState, logout: nostrLogout, loginWithProfile } = useNostr();

  // Sidebar state (desktop only)
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const sidebarToggleRef = useRef<HTMLButtonElement>(null);
  // Zoomed in, the sidebar lies over the editor (App.css): it goes away when it is done.
  const sidebarCoversEditor = () => window.matchMedia('(max-width: 768px)').matches;
  const closeSidebarOverEditor = () => {
    if (!sidebarCoversEditor()) return;
    setSidebarOpen(false);
    sidebarToggleRef.current?.focus();
  };
  const [sidebarRefreshKey, setSidebarRefreshKey] = useState(0);
  const isDesktop = hasLocalStorage();

  // Auto-unlock state for stored keys (desktop only)
  const [showUnlockModal, setShowUnlockModal] = useState(false);
  const [storedKeyInfo, setStoredKeyInfo] = useState<StoredKeyInfo | null>(null);
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const hasCheckedStoredKey = useRef(false);

  // Check for updates on launch (desktop only)
  useEffect(() => {
    if (!isTauri()) return;

    const checkUpdate = async () => {
      const update = await checkForUpdate();
      if (update) {
        setUpdateInfo(update);
        setShowUpdateModal(true);
      }
    };

    // Delay check by 2 seconds to let the app fully load
    const timer = setTimeout(checkUpdate, 2000);
    return () => clearTimeout(timer);
  }, []);

  // Get app version on launch (desktop only)
  useEffect(() => {
    getAppVersion().then(setAppVersion);
  }, []);

  // Check for stored key on launch and auto-unlock (desktop only)
  // Only runs once on mount - not when user signs out
  useEffect(() => {
    if (!isTauri() || nostrState.isLoggedIn || hasCheckedStoredKey.current) return;

    hasCheckedStoredKey.current = true;

    const checkKey = async () => {
      const result = await tryAutoUnlockStoredKey();
      setStoredKeyInfo(result.storedKeyInfo);

      if (result.success && result.profile) {
        loginWithProfile(result.profile);
      } else if (result.showUnlockModal) {
        setShowUnlockModal(true);
      }
    };

    checkKey();
  }, [nostrState.isLoggedIn, loginWithProfile]);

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
  // placeholders like the `33` this app wrote until 2026-12) or carry one that MSP
  // guessed when it was made. Measure those files in the background, a few at a
  // time, so the feed can be saved and a wrong size gets corrected.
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

  // Put a feed from outside on screen. `origin` is what it remembers about where it
  // came from: the URL, the name of its file, its file in the local feeds folder.
  const openFeed = (xml: string, origin: Pick<PublisherFeed, 'sourceUrl' | 'sourceFileName' | 'localFile'>) => {
    const { sourceUrl, sourceFileName, localFile } = origin;
    try {
      // Check if this is a publisher feed
      if (isPublisherFeed(xml)) {
        const publisherFeed = parsePublisherRssFeed(xml);
        // Attach source URL if provided (for auto-populating Publisher Feed URL field)
        if (sourceUrl) {
          publisherFeed.sourceUrl = sourceUrl;
        }
        Object.assign(publisherFeed, { sourceFileName, localFile });
        dispatch({ type: 'SET_PUBLISHER_FEED', payload: publisherFeed });
        return;
      }

      // Check if this is a video feed
      if (isVideoFeed(xml)) {
        const videoFeed = Object.assign(parseRssFeed(xml), { sourceFileName, localFile });
        dispatch({ type: 'SET_VIDEO_FEED', payload: videoFeed });
        measureOpenedSizes(videoFeed.tracks);
        return;
      }

      // Parse as regular album feed
      const album = Object.assign(parseRssFeed(xml), { sourceFileName, localFile });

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

      dispatch({ type: 'SET_ALBUM', payload: album });
      measureOpenedSizes(album.tracks);
    } catch (err) {
      alert('Failed to parse feed: ' + (err instanceof Error ? err.message : 'Unknown error'));
    }
  };

  // The name that the feed's own file has on its server is proposed again for a
  // download. Pasted XML and an MSP-hosted feed have none.
  const handleImport = (xml: string, sourceUrl?: string, fileName?: string) => {
    const sourceFileName = fileName ? fileNameOfFile(fileName) : sourceUrl ? fileNameOfUrl(sourceUrl) : undefined;
    openFeed(xml, { sourceUrl, sourceFileName });
  };

  const handleLoadAlbum = (album: Album) => {
    // Clear stale hosted credentials - Nostr/music imports don't use pending hosted storage
    pendingHostedStorage.clear();
    dispatch({ type: 'SET_ALBUM', payload: album });
    measureOpenedSizes(album.tracks);
  };

  const handleNew = (feedType: FeedType = 'album') => {
    setPendingNewFeedType(feedType);
    setShowConfirmNewModal(true);
  };

  const handleConfirmNew = () => {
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
    setShowConfirmNewModal(false);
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

  const handleSidebarLoadFeed = ({ xml, sourceFileName, localFile }: OpenedLocalFeed) => {
    if (state.isDirty) {
      const proceed = confirm('You have unsaved changes. Load this feed anyway?');
      if (!proceed) return;
    }
    // This also switches to the type of the feed. handleSwitchFeedType() must not run
    // here: it still sees the state before, and puts an empty video or publisher feed
    // over the one just opened.
    openFeed(xml, { sourceFileName, localFile });
    closeSidebarOverEditor();
  };

  return (
    <>
      <div className="app">
        <header className="header">
          <div className="header-left">
            {isDesktop && (
              <button
                ref={sidebarToggleRef}
                className={`sidebar-toggle${sidebarOpen ? ' active' : ''}`}
                onClick={() => setSidebarOpen(!sidebarOpen)}
                onKeyDown={e => { if (e.key === 'Escape') closeSidebarOverEditor(); }}
                aria-label={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
                title="Toggle feed sidebar"
              >
                ☰
              </button>
            )}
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
                  <button
                    className="dropdown-item"
                    onClick={() => { openUrl('https://podtards.com/bae35f5f42e952ff9e3f9fa0fc4c6c0de179cce6a6e08dd1f4cc19d9b2120dfe.mp4'); setShowDropdown(false); }}
                  >
                    🎬 Overview Video
                  </button>
                  <button
                    className="dropdown-item"
                    onClick={() => { openUrl('https://podtards.com/579676ff386928d3eb1275ead3d11be25200707dccc20f40ad95c3192f5faf0c.mp4'); setShowDropdown(false); }}
                  >
                    🎬 Publisher Overview
                  </button>
                  <button
                    className="dropdown-item"
                    onClick={() => { toggleTheme(); setShowDropdown(false); }}
                  >
                    {theme === 'dark' ? '☀️' : '🌙'} Switch to {theme === 'dark' ? 'Light' : 'Dark'} Mode
                  </button>
                  <button
                    className="dropdown-item"
                    onClick={() => { toggleExperimental(); setShowDropdown(false); }}
                  >
                    🧪 {showExperimental ? 'Hide' : 'Show'} Experimental Features
                  </button>
                  {/* Beta features ship to production; users opt in here. */}
                  <button
                    className="dropdown-item"
                    title="Turn on editor features still in testing, marked 🧪"
                    onClick={() => { toggleBeta(); setShowDropdown(false); }}
                  >
                    🧪 {showBeta ? 'Hide' : 'Show'} Beta Features
                  </button>
                  {isTauri() && (
                    <button
                      className="dropdown-item"
                      onClick={async () => {
                        setShowDropdown(false);
                        try {
                          const update = await checkForUpdate(true);
                          if (update) {
                            setUpdateInfo(update);
                            setShowUpdateModal(true);
                          } else {
                            alert('You are running the latest version!');
                          }
                        } catch (err) {
                          alert('Update check failed: ' + (err instanceof Error ? err.message : String(err)));
                        }
                      }}
                    >
                      🔄 Check for Updates
                    </button>
                  )}
                  <div className="dropdown-divider" />
                  {nostrState.isLoggedIn ? (
                    <>
                    <button
                      className="dropdown-item"
                      onClick={async () => {
                        setSwitchFromPubkey(nostrState.user?.pubkey ?? null);
                        setShowDropdown(false);
                        try {
                          const keyInfo = await checkStoredKey();
                          setSwitchStoredKeyInfo(keyInfo);
                          nostrLogout();
                          setShowSwitchAccountModal(true);
                        } catch {
                          // Fall back to full sign-in modal if key check fails
                          nostrLogout();
                          setShowNostrConnectModal(true);
                        }
                      }}
                    >
                      🔄 Switch Account
                    </button>
                    <button
                      className="dropdown-item"
                      onClick={() => { nostrLogout(); setShowDropdown(false); }}
                    >
                      🚪 Sign Out (nostr)
                    </button>
                    </>
                  ) : (
                    <button
                      className="dropdown-item"
                      onClick={() => { setShowNostrConnectModal(true); setShowDropdown(false); }}
                    >
                      🔑 Sign In (nostr)
                    </button>
                  )}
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
                  <div className="dropdown-version">v{appVersion ?? __APP_VERSION__}</div>
                </div>
              )}
            </div>
          </div>
        </header>
        <BetaBanner />
        <div className="app-body">
          {isDesktop && (
            <FeedSidebar
              isOpen={sidebarOpen}
              onLoadFeed={handleSidebarLoadFeed}
              onEscape={closeSidebarOverEditor}
              onDeleteFeed={(id) => dispatch({ type: 'FORGET_LOCAL_FILE', payload: id })}
              currentFeedId={activeLocalFile(state)?.id}
              refreshKey={sidebarRefreshKey}
            />
          )}
          {/* Zoomed in, the open sidebar would cover what gets the focus here. */}
          <div className="app-content" onFocus={() => { if (sidebarOpen && sidebarCoversEditor()) setSidebarOpen(false); }}>
            {state.feedType === 'publisher' ? <PublisherEditor /> : <Editor key={`${state.feedType}-${state.album?.podcastGuid}-${state.videoFeed?.podcastGuid}`} />}
          </div>
        </div>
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
        </div>
      </div>

      {showImportModal && (
        <ImportModal
          onClose={() => setShowImportModal(false)}
          onImport={handleImport}
          onLoadAlbum={handleLoadAlbum}
          isLoggedIn={nostrState.isLoggedIn}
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
          onLocalFeedSaved={({ feed_type, localFile, sourceFileName }, podcastGuid) => {
            dispatch({ type: 'SET_LOCAL_FILE', payload: { feedType: feed_type, podcastGuid, localFile, sourceFileName } });
            setSidebarRefreshKey(k => k + 1);
          }}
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
        <NostrConnectModal onClose={() => { setShowNostrConnectModal(false); setSwitchFromPubkey(null); }} excludePubkey={switchFromPubkey ?? undefined} />
      )}

      <KeyStorageModal
        isOpen={showSwitchAccountModal}
        onClose={() => { setShowSwitchAccountModal(false); setSwitchFromPubkey(null); setSwitchStoredKeyInfo(undefined); }}
        mode="unlock"
        storedKeyInfo={switchStoredKeyInfo}
        excludePubkey={switchFromPubkey ?? undefined}
        onUnlock={(profile) => { loginWithProfile(profile); setShowSwitchAccountModal(false); setSwitchFromPubkey(null); setSwitchStoredKeyInfo(undefined); }}
      />

      <ConfirmModal
        isOpen={showConfirmNewModal}
        title={pendingNewFeedType === 'publisher' ? 'Create New Publisher Feed' : pendingNewFeedType === 'video' ? 'Create New Video Feed' : 'Create New Album'}
        message={`Create a new ${pendingNewFeedType === 'publisher' ? 'Publisher Feed' : pendingNewFeedType === 'video' ? 'Video Feed' : 'Album'}? This will clear all current data for this feed type.`}
        confirmText="Create"
        cancelText="Cancel"
        variant="warning"
        onConfirm={handleConfirmNew}
        onCancel={() => setShowConfirmNewModal(false)}
      />

      {showUpdateModal && updateInfo && (
        <UpdateModal
          updateInfo={updateInfo}
          onClose={() => setShowUpdateModal(false)}
        />
      )}

      {/* Auto-unlock modal for stored keys (desktop only) */}
      <KeyStorageModal
        isOpen={showUnlockModal}
        onClose={() => setShowUnlockModal(false)}
        mode="unlock"
        storedKeyInfo={storedKeyInfo || undefined}
        onUnlock={(profile: NostrProfile) => {
          loginWithProfile(profile);
          setShowUnlockModal(false);
        }}
      />
    </>
  );
}

// Main App
function App() {
  const isAdminRoute = window.location.pathname === '/admin';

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
