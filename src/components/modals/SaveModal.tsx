import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { generateRssFeed, generatePublisherRssFeed, downloadXml, copyToClipboard } from '../../utils/xmlGenerator';
import { REUPLOAD_NOTE, feedFileName } from '../../utils/downloadName';
import { saveFeedToNostr, publishNostrMusicTracks, deleteNostrMusicTracks } from '../../utils/nostrSync';
import { uploadFeedToBlossom } from '../../utils/blossom';
import type { PublishProgress } from '../../utils/nostrSync';
import type { Album, PublisherFeed } from '../../types/feed';
import type { FeedType } from '../../store/feedStore';
import {
  getHostedFeedInfo,
  saveHostedFeedInfo,
  clearHostedFeedInfo,
  createHostedFeed,
  updateHostedFeed,
  buildHostedUrl,
  downloadHostedFeedBackup,
  generateEditToken,
  createHostedFeedWithNostr,
  updateHostedFeedWithNostr,
  linkNostrToFeed,
  type HostedFeedInfo
} from '../../utils/hostedFeed';
import { createOrClaimHostedFeed, type HostedOwner } from '../../utils/claimHostedFeed';
import { linkHostedFeed } from '../../utils/linkHostedFeed';
import { getSaveBlockers, formatSaveBlockers, type SaveTarget } from '../../utils/feedChecks';
import { albumStorage, videoStorage, publisherStorage, pendingHostedStorage } from '../../utils/storage';
import { saveFeedLocal, hasLocalStorage, type OpenedLocalFeed } from '../../utils/localFeedStorage';
import { extractErrorMessage } from '../../utils/errorHandling';
import { useNostr } from '../../store/nostrStore';
import { OldUrlNotice, UnlinkQuestion } from './HostedFeedNotices';
import { ModalWrapper } from './ModalWrapper';
import { apiFetch, isTauri } from '../../utils/api';
import { getFeedUrlError, normalizeFeedUrl } from '../../utils/urlValidation';
import { verifyFeedUrl, isGuardRefusal, FORCED_SUBMIT_NOTE } from '../../utils/verifyFeedUrl';

const DEFAULT_BLOSSOM_SERVER = 'https://blossom.primal.net/';

type SaveMode = 'local' | 'download' | 'clipboard' | 'nostr' | 'nostrMusic' | 'blossom' | 'hosted' | 'podcastIndex' | 'podping';

interface SaveDestination {
  value: SaveMode;
  label: string;
  blurb: string;
}

// Single source of truth for the destination dropdown. `blurb` is the short
// inline description; the richer wording lives in the ℹ️ help popup below.
const SAVE_DESTINATIONS: SaveDestination[] = [
  { value: 'local', label: isTauri() ? 'Save to Computer' : 'Local Storage', blurb: isTauri() ? 'Save in this app on this computer only' : 'Save in this browser only' },
  { value: 'download', label: 'Download XML', blurb: 'Download the RSS feed as an XML file' },
  { value: 'clipboard', label: 'Copy to Clipboard', blurb: 'Copy the RSS XML to your clipboard' },
  { value: 'hosted', label: 'Host on MSP', blurb: 'Permanent URL hosted on MSP — use in any podcast app' },
  { value: 'podcastIndex', label: 'Submit to Podcast Index', blurb: 'Notify Podcast Index so apps re-crawl your feed' },
  { value: 'podping', label: 'Send Podping', blurb: 'Broadcast a podping so apps know the feed updated' },
  { value: 'nostr', label: 'Save RSS feed to Nostr', blurb: 'Back up the full RSS inside a Nostr event' },
  { value: 'nostrMusic', label: 'Publish to Nostr Music', blurb: 'Per-track Nostr events for Nostr-native music apps like Sunami' },
  { value: 'blossom', label: 'Publish RSS feed to a Blossom server', blurb: 'Host the RSS on a Blossom server' },
];

interface SaveModalProps {
  onClose: () => void;
  album: Album;
  publisherFeed?: PublisherFeed | null;
  feedType?: FeedType;
  isDirty: boolean;
  isLoggedIn: boolean;
  onImport?: (xml: string) => void;
  /** `podcastGuid`: of the feed that was saved. Another one can be open by now. */
  onLocalFeedSaved?: (saved: OpenedLocalFeed, podcastGuid: string) => void;
}

export function SaveModal({ onClose, album, publisherFeed, feedType = 'album', isDirty, isLoggedIn, onImport, onLocalFeedSaved }: SaveModalProps) {
  const { state: nostrState } = useNostr();
  const [mode, setMode] = useState<SaveMode>('local');
  const [destOpen, setDestOpen] = useState(false);
  const [destMenuPos, setDestMenuPos] = useState<{ left: number; width: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  const destRef = useRef<HTMLDivElement>(null);
  const destMenuRef = useRef<HTMLUListElement>(null);
  const isPublisherMode = feedType === 'publisher';
  const isVideoMode = feedType === 'video';

  // Helper to get current feed's GUID and title based on mode
  const currentFeedGuid = isPublisherMode && publisherFeed ? publisherFeed.podcastGuid : album.podcastGuid;
  const currentFeedTitle = isPublisherMode && publisherFeed ? publisherFeed.title : album.title;
  // Listing set to hidden (utils/listing.ts). A hosted save still pings Podcast
  // Index so it re-reads the feed and drops it, but never asks it to add the feed
  // (hasItunesBlock in api/_utils/feedUtils.ts). An update still gets back the id
  // the feed had while it was listed, so the "submitted ... add manually" box
  // below would be wrong: adding it by hand undoes the choice. Ported from
  // MSP-2.0#150, whose own SaveModal changes the sync could not bring.
  const feedHidden = !!(isPublisherMode && publisherFeed ? publisherFeed.itunesBlock : album.itunesBlock);

  // Helper function to generate XML for current feed type
  const generateCurrentFeedXml = () => {
    if (isPublisherMode && publisherFeed) {
      return generatePublisherRssFeed(publisherFeed);
    }
    return generateRssFeed(album);
  };

  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [progress, setProgress] = useState<PublishProgress | null>(null);
  const [blossomServer, setBlossomServer] = useState(DEFAULT_BLOSSOM_SERVER);
  const [feedUrl, setFeedUrl] = useState<string | null>(null);
  const [stableUrl, setStableUrl] = useState<string | null>(null);
  const [hostedInfo, setHostedInfo] = useState<HostedFeedInfo | null>(null);
  const [hostedUrl, setHostedUrl] = useState<string | null>(null);
  const [legacyHostedInfo, setLegacyHostedInfo] = useState<HostedFeedInfo | null>(null); // For feeds with mismatched feedId
  // The save of the old address failed. Kept here, because the record on this computer is
  // the new address's by then: a retry is possible until the dialog closes.
  const [oldUrlFailure, setOldUrlFailure] = useState<{ info: HostedFeedInfo; reason: string } | null>(null);
  const [askUnlink, setAskUnlink] = useState(false);
  const [showRestore, setShowRestore] = useState(false);
  const [restoreFeedId, setRestoreFeedId] = useState('');
  const [restoreToken, setRestoreToken] = useState('');
  const [restoreLoading, setRestoreLoading] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [tokenAcknowledged, setTokenAcknowledged] = useState(false);
  const [linkingNostr, setLinkingNostr] = useState(false);
  const [podcastIndexUrl, setPodcastIndexUrl] = useState('');
  // Latch: set when the reachability check (or the server guard) warns, so a
  // second click submits anyway. Cleared whenever the URL changes.
  const [podcastIndexBypassVerify, setPodcastIndexBypassVerify] = useState(false);
  const [podcastIndexVerifyWarning, setPodcastIndexVerifyWarning] = useState<string | null>(null);
  const [submittingToIndex, setSubmittingToIndex] = useState(false);
  const [podcastIndexPageUrl, setPodcastIndexPageUrl] = useState<string | null>(null);
  const [podcastIndexPending, setPodcastIndexPending] = useState(false); // True when a hosted save notified PI (shows the Podcast Index box)
  const [isDraft, setIsDraft] = useState(false);
  // The person changed the draft box here. Until then an update doesn't send the box: this
  // computer may not know that the feed is a draft, and the server keeps the state it has.
  const [draftChosen, setDraftChosen] = useState(false);
  const [podpingUrl, setPodpingUrl] = useState('');
  const [sendingPodping, setSendingPodping] = useState(false);
  const [unpublishingNostrMusic, setUnpublishingNostrMusic] = useState(false);

  // Check if feed is linked to current user's Nostr identity
  const isNostrLinked = hostedInfo?.ownerPubkey && nostrState.user?.pubkey === hostedInfo.ownerPubkey;

  // An upload or a link writes the record again when it ends, so Unlink and Restore wait for it.
  const hostedBusy = loading || linkingNostr;
  // The edit token that Unlink deletes. None: an account owns the feed, and nothing is lost.
  const tokenToLose = [hostedInfo, legacyHostedInfo, oldUrlFailure?.info].find((info) => info?.editToken);
  const accountOwnsIt = tokenToLose === hostedInfo && !!isNostrLinked;

  // Helper to get button text based on mode and loading state
  const getButtonText = () => {
    if (mode === 'podcastIndex') return submittingToIndex ? 'Submitting...' : 'Submit';
    if (mode === 'podping') return sendingPodping ? 'Sending…' : 'Send Podping';
    if (loading) {
      if (mode === 'nostrMusic' || mode === 'blossom' || mode === 'hosted') return 'Uploading...';
      if (mode === 'download') return 'Downloading...';
      if (mode === 'clipboard') return 'Copying...';
      return 'Saving...';
    }
    if (mode === 'nostrMusic') return 'Publish';
    if (mode === 'blossom' || mode === 'hosted') return 'Upload';
    if (mode === 'download') return 'Download';
    if (mode === 'clipboard') return 'Copy to Clipboard';
    return 'Save';
  };

  // Helper to determine if button should be disabled
  const isButtonDisabled = () => {
    if (mode === 'podcastIndex') return submittingToIndex || !podcastIndexUrl.trim();
    if (mode === 'podping') return sendingPodping || !podpingUrl.trim();
    if (loading) return true;
    if (mode === 'hosted' && !hostedInfo && !legacyHostedInfo && !tokenAcknowledged) return true;
    return false;
  };

  // Auto-populate Podcast Index URL when a hosted URL becomes available
  useEffect(() => {
    if (mode === 'blossom' && stableUrl) {
      setPodcastIndexUrl(stableUrl);
    } else if ((mode === 'hosted' || mode === 'podcastIndex') && hostedUrl) {
      setPodcastIndexUrl(hostedUrl);
    }
  }, [mode, hostedUrl, stableUrl]);

  // Pre-fill Podping URL from the best-known stable URL when entering podping mode
  useEffect(() => {
    if (mode === 'podping' && !podpingUrl) {
      setPodpingUrl(hostedUrl ?? stableUrl ?? '');
    }
  }, [mode, hostedUrl, stableUrl, podpingUrl]);

  // Generate token when selecting hosted mode for a new feed
  useEffect(() => {
    if (mode === 'hosted' && !hostedInfo && !legacyHostedInfo && !pendingToken && !showRestore) {
      setPendingToken(generateEditToken());
    }
  }, [mode, hostedInfo, legacyHostedInfo, pendingToken, showRestore]);

  // Close the destination dropdown when clicking outside it. The menu is
  // portaled to <body> (to escape the modal's overflow clipping), so the
  // outside check has to ignore the portaled menu too.
  useEffect(() => {
    if (!destOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (destRef.current?.contains(target) || destMenuRef.current?.contains(target)) return;
      setDestOpen(false);
    };
    // The fixed-positioned menu detaches from the trigger when the page/modal
    // scrolls, so close it — but ignore the menu's OWN internal scroll (capture
    // phase sees it), otherwise scrolling the option list would close the menu.
    const handleScroll = (e: Event) => {
      if (destMenuRef.current && e.target instanceof Node && destMenuRef.current.contains(e.target)) return;
      setDestOpen(false);
    };
    const handleResize = () => setDestOpen(false);
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('resize', handleResize);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [destOpen]);

  // Measure the trigger so the portaled menu sits beside it, sized to the
  // available viewport space (flipping above when there's more room there).
  const openDestMenu = () => {
    if (destRef.current) {
      const r = destRef.current.getBoundingClientRect();
      const margin = 8;
      const spaceBelow = window.innerHeight - r.bottom - margin;
      const spaceAbove = r.top - margin;
      const placeAbove = spaceBelow < 240 && spaceAbove > spaceBelow;
      // Keep the menu compact (it scrolls internally) but never taller than the
      // space available on the chosen side.
      const CAP = 340;
      setDestMenuPos(
        placeAbove
          ? { left: r.left, width: r.width, bottom: window.innerHeight - r.top + 4, maxHeight: Math.min(spaceAbove, CAP) }
          : { left: r.left, width: r.width, top: r.bottom + 4, maxHeight: Math.min(spaceBelow, CAP) }
      );
    }
    setDestOpen(true);
  };

  // Check for existing hosted feed on mount, and apply pending credentials
  useEffect(() => {
    if (!currentFeedGuid) return;

    // Check for pending credentials from import
    const pending = pendingHostedStorage.load();
    if (pending) {
      // Only use pending credentials if they match the current feed's GUID
      if (pending.feedId === currentFeedGuid) {
        saveHostedFeedInfo(currentFeedGuid, pending);
        pendingHostedStorage.clear();
        setHostedInfo(pending);
        setIsDraft(pending.isDraft === true);
        setHostedUrl(buildHostedUrl(pending.feedId));
        return;
      } else {
        // Pending credentials don't match current feed - discard them
        // (They're stale from a previous import, not a legacy migration)
        pendingHostedStorage.clear();
      }
    }

    const info = getHostedFeedInfo(currentFeedGuid);
    if (info) {
      // Check if feedId matches podcastGuid (legacy feeds may have different IDs)
      if (info.feedId === currentFeedGuid) {
        setHostedInfo(info);
        setIsDraft(info.isDraft === true);
        setHostedUrl(buildHostedUrl(info.feedId));
      } else {
        // Legacy feed with mismatched ID - keep it to update both URLs on save
        setLegacyHostedInfo(info);
        setIsDraft(info.isDraft === true);
        // Show the correct URL (podcastGuid) as the primary
        setHostedUrl(buildHostedUrl(currentFeedGuid));
      }
    }
  }, [currentFeedGuid]);

  // Restore feed credentials from saved token
  const handleRestore = async () => {
    if (!restoreFeedId.trim() || !restoreToken.trim()) {
      setMessage({ type: 'error', text: 'Please enter both Feed ID and Edit Token' });
      return;
    }

    setRestoreLoading(true);
    setMessage(null);

    try {
      const newInfo = await linkHostedFeed(restoreFeedId, restoreToken.trim(), currentFeedGuid);
      saveHostedFeedInfo(currentFeedGuid, newInfo);
      if (newInfo.feedId === currentFeedGuid) setHostedInfo(newInfo);
      else setLegacyHostedInfo(newInfo);
      // A box that the person ticked stays ticked. Else it shows what MSP says, and the
      // next upload doesn't send it: the draft state can be unknown here.
      if (!(draftChosen && isDraft)) {
        setIsDraft(newInfo.isDraft === true);
        setDraftChosen(false);
      }
      setHostedUrl(buildHostedUrl(currentFeedGuid));
      setShowRestore(false);
      setRestoreFeedId('');
      setRestoreToken('');
      setMessage({ type: 'success', text: 'Credentials linked. The feed on MSP is unchanged: upload to send what is in the editor.' });
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Invalid credentials' });
    } finally {
      setRestoreLoading(false);
    }
  };

  // Import feed content and restore credentials
  const handleImportAndRestore = async () => {
    if (!restoreFeedId.trim() || !restoreToken.trim()) {
      setMessage({ type: 'error', text: 'Please enter both Feed ID and Edit Token' });
      return;
    }

    if (!onImport) {
      setMessage({ type: 'error', text: 'Import not available' });
      return;
    }

    setRestoreLoading(true);
    setMessage(null);

    try {
      // Fetch the feed XML (public, no auth needed)
      const feedUrl = buildHostedUrl(restoreFeedId.trim());
      const response = await fetch(feedUrl);
      if (!response.ok) {
        throw new Error('Feed not found');
      }
      const xml = await response.text();

      // Verify the token works by doing a test (we'll update after import)
      // For now just save the credentials - they'll be validated on next save
      const newInfo: HostedFeedInfo = {
        feedId: restoreFeedId.trim(),
        editToken: restoreToken.trim(),
        createdAt: Date.now(),
        lastUpdated: Date.now()
      };

      // Import the feed content
      onImport(xml);

      // Save credentials (using the imported feed's podcastGuid will happen after import)
      // Store with a temporary key, will be updated when user saves
      pendingHostedStorage.save(newInfo);

      setShowRestore(false);
      setRestoreFeedId('');
      setRestoreToken('');
      onClose();
      setMessage({ type: 'success', text: 'Feed imported! Save to verify your token.' });
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Failed to import feed' });
    } finally {
      setRestoreLoading(false);
    }
  };

  // Save the old address of a feed. It never stops the upload to the new one, but the person
  // sees a failure and can try that address again.
  const saveOldUrl = async (info: HostedFeedInfo, xml: string, draft: boolean): Promise<boolean> => {
    try {
      // A ticked draft box keeps the old address quiet too. An unticked one is not
      // sent: publishing a draft announces the new address only, not both.
      await updateHostedFeed(info.feedId, info.editToken, xml, currentFeedTitle, draft || undefined);
      setOldUrlFailure(null);
      return true;
    } catch (err) {
      setOldUrlFailure({ info, reason: extractErrorMessage(err, 'Failed to update feed') });
      return false;
    }
  };

  const handleRetryOldUrl = async () => {
    if (!oldUrlFailure) return;
    setLoading(true);
    setMessage(null);
    setAskUnlink(false);
    const saved = await saveOldUrl(oldUrlFailure.info, generateCurrentFeedXml(), isDraft);
    setMessage(saved ? { type: 'success', text: 'Old URL updated!' } : { type: 'error', text: 'The old URL is still not updated.' });
    setLoading(false);
  };

  // False: there is no backup file, because the person cancelled or the write failed.
  const saveTokenFile = async (feedId: string, editToken: string): Promise<boolean> => {
    setMessage(null);
    try {
      return await downloadHostedFeedBackup(feedId, editToken, currentFeedTitle, currentFeedGuid);
    } catch (e) {
      // Tauri rejects with the text itself, not with an Error.
      setMessage({ type: 'error', text: `Could not save the backup file: ${typeof e === 'string' ? e : extractErrorMessage(e, 'unknown error')}` });
      return false;
    }
  };

  const handleUnlink = () => {
    clearHostedFeedInfo(currentFeedGuid);
    setHostedInfo(null);
    setLegacyHostedInfo(null);
    setOldUrlFailure(null);
    setAskUnlink(false);
    setHostedUrl(null);
    setMessage({ type: 'success', text: isTauri() ? 'Feed unlinked from this computer' : 'Feed unlinked from this browser' });
  };

  const handleSave = async () => {
    setLoading(true);
    setMessage(null);
    setAskUnlink(false);
    setProgress(null);

    // Validate required fields only for publishing modes (not local/download/clipboard/podping).
    // The rules live in feedChecks.ts so the Feed check panel shows exactly what this refuses.
    // A new hosted feed is keyed by its GUID, which the server requires to be a UUID —
    // catching that here beats an opaque 400 after the upload starts.
    const saveTarget: SaveTarget | null =
      ['local', 'download', 'clipboard', 'podcastIndex', 'podping'].includes(mode) ? null
        : mode === 'nostrMusic' ? 'nostrMusic'
          : mode === 'hosted' && !hostedInfo ? 'hostedCreate'
            : 'publish';
    if (saveTarget) {
      const blockers = getSaveBlockers({ feedType, album, publisherFeed: publisherFeed ?? null }, saveTarget);
      if (blockers.length > 0) {
        setMessage({ type: 'error', text: formatSaveBlockers(blockers) });
        setLoading(false);
        return;
      }
    }

    // Helper to show success and auto-close
    const showSuccessAndClose = (text: string, delay = 1500) => {
      setMessage({ type: 'success', text });
      setTimeout(() => onClose(), delay);
    };

    try {
      switch (mode) {
        case 'local':
          if (isPublisherMode && publisherFeed) {
            publisherStorage.save(publisherFeed);
          } else if (isVideoMode) {
            videoStorage.save(album);
          } else {
            albumStorage.save(album);
          }
          // Also save to local feed storage on desktop (for sidebar listing)
          if (hasLocalStorage()) {
            try {
              const localXml = generateCurrentFeedXml();
              const localFeedType = isPublisherMode ? 'publisher' as const : isVideoMode ? 'video' as const : 'album' as const;
              const { title, localFile, sourceFileName } = isPublisherMode && publisherFeed ? publisherFeed : album;
              const author = isPublisherMode ? publisherFeed?.author : undefined;
              onLocalFeedSaved?.(await saveFeedLocal({
                title: title || '',
                feedType: localFeedType,
                xml: localXml,
                localFile,
                sourceFileName,
                downloadName: title?.trim() || sourceFileName ? feedFileName(title, author, sourceFileName) : undefined
              }), currentFeedGuid);
            } catch (e) {
              console.error('Failed to save to local feed storage:', e);
              setMessage({
                type: 'error',
                // Tauri rejects with the text itself, not with an Error.
                text: `Could not save to your computer: ${typeof e === 'string' ? e : extractErrorMessage(e, 'unknown error')}. No saved file was changed.`
              });
              break;
            }
          }
          showSuccessAndClose(isTauri() ? 'Saved to computer' : 'Saved to browser storage');
          break;
        case 'download': {
          const xml = generateCurrentFeedXml();
          const feedTitle = isPublisherMode && publisherFeed ? publisherFeed.title : album.title;
          const author = isPublisherMode ? publisherFeed?.author : undefined;
          const { sourceFileName } = isPublisherMode && publisherFeed ? publisherFeed : album;
          downloadXml(xml, feedFileName(feedTitle, author, sourceFileName));
          showSuccessAndClose('Download started');
          break;
        }
        case 'clipboard': {
          const xmlContent = generateCurrentFeedXml();
          await copyToClipboard(xmlContent);
          showSuccessAndClose('Copied to clipboard');
          break;
        }
        case 'nostr': {
          const nostrResult = isPublisherMode && publisherFeed
            ? await saveFeedToNostr(publisherFeed, 'publisher', isDirty)
            : await saveFeedToNostr(album, 'album', isDirty);
          if (nostrResult.success) {
            showSuccessAndClose(nostrResult.message);
          } else {
            setMessage({ type: 'error', text: nostrResult.message });
          }
          break;
        }
        case 'nostrMusic': {
          const musicResult = await publishNostrMusicTracks(album, undefined, setProgress);
          setProgress(null);
          // Show error/warning if not all tracks published or playlist failed
          const allTracksPublished = musicResult.publishedCount === album.tracks.length;
          const playlistExpected = album.tracks.length >= 2;
          const hasPartialFailure = !allTracksPublished || (playlistExpected && !musicResult.playlistPublished);
          if (musicResult.success && !hasPartialFailure) {
            showSuccessAndClose(musicResult.message);
          } else {
            setMessage({ type: 'error', text: musicResult.message });
          }
          break;
        }
        case 'blossom': {
          const blossomResult = isPublisherMode && publisherFeed
            ? await uploadFeedToBlossom(publisherFeed, 'publisher', blossomServer)
            : await uploadFeedToBlossom(album, 'album', blossomServer);
          if (blossomResult.success) {
            if (blossomResult.url) {
              setFeedUrl(blossomResult.url);
            }
            if (blossomResult.stableUrl) {
              setStableUrl(blossomResult.stableUrl);
            }
          }
          setMessage({
            type: blossomResult.success ? 'success' : 'error',
            text: blossomResult.message
          });
          break;
        }
        case 'hosted': {
          const hostedXml = generateCurrentFeedXml();
          const draftToSend = draftChosen ? isDraft : undefined;
          // What the server did with the feed is what the dialog shows from here on.
          const showDraftState = (saved: { isDraft?: boolean }) => {
            setIsDraft(saved.isDraft === true);
            setDraftChosen(false);
          };

          // If there's a legacy feed with mismatched feedId, update it first
          const oldUrlFailed = legacyHostedInfo && legacyHostedInfo.feedId !== currentFeedGuid
            ? !(await saveOldUrl(legacyHostedInfo, hostedXml, draftToSend === true))
            : oldUrlFailure !== null;
          // The notice and its retry live in this dialog, so it stays open with them.
          const finish = (text: string) => (oldUrlFailed ? setMessage({ type: 'success', text }) : showSuccessAndClose(text));

          if (hostedInfo) {
            // Update existing feed - use Nostr auth if linked, otherwise token
            let updateResult;
            if (isNostrLinked) {
              updateResult = await updateHostedFeedWithNostr(hostedInfo.feedId, hostedXml, currentFeedTitle, draftToSend);
            } else {
              updateResult = await updateHostedFeed(hostedInfo.feedId, hostedInfo.editToken, hostedXml, currentFeedTitle, draftToSend);
            }
            const updatedInfo = { ...hostedInfo, lastUpdated: Date.now(), isDraft: updateResult.isDraft || undefined };
            saveHostedFeedInfo(currentFeedGuid, updatedInfo);
            setHostedInfo(updatedInfo);
            showDraftState(updateResult);

            // Show PI notification result
            if (updateResult.isDraft) {
              finish('Feed updated as draft!');
            } else if (feedHidden) {
              setPodcastIndexPending(true);
              setMessage({ type: 'success', text: 'Feed updated!' });
            } else if (updateResult.podcastIndexId) {
              setPodcastIndexPending(true);
              setMessage({ type: 'success', text: 'Feed updated! Podcast Index notified.' });
            } else {
              finish('Feed updated!');
            }
          } else if (pendingToken || legacyHostedInfo) {
            // Create new feed at correct URL - use Nostr auth if user opted in
            // Use legacy token if available, otherwise use pending token
            const tokenToUse = legacyHostedInfo?.editToken || pendingToken;
            if (!tokenToUse) {
              throw new Error('No edit token available');
            }

            let newInfo: HostedFeedInfo;
            const shouldLinkNostr = isLoggedIn && nostrState.user?.pubkey;
            // No local record doesn't mean a new feed: the record is per site address
            // (and the desktop app has its own), so a feed saved elsewhere arrives here
            // and the create 409s. Then save it as its signed-in owner instead (see
            // claimHostedFeed.ts). Nostr only: this modal's later saves authorize by
            // edit token or Nostr, so a record claimed by email, with no token, could
            // not be saved again.
            const owners: HostedOwner[] = shouldLinkNostr ? ['nostr'] : [];
            const outcome = await createOrClaimHostedFeed({
              create: () => shouldLinkNostr
                ? createHostedFeedWithNostr(hostedXml, currentFeedTitle, currentFeedGuid, tokenToUse, isDraft)
                : createHostedFeed(hostedXml, currentFeedTitle, currentFeedGuid, tokenToUse, isDraft),
              owners,
              update: () => updateHostedFeedWithNostr(currentFeedGuid, hostedXml, currentFeedTitle, draftToSend)
            });

            if (outcome.kind === 'claimed') {
              const updateResult = outcome.result;
              // No edit token: the pending one was never accepted by the server, and
              // the owning identity is what authorizes later saves (as after an import
              // from "My Hosted Feeds").
              const claimedInfo: HostedFeedInfo = {
                feedId: currentFeedGuid,
                editToken: '',
                createdAt: Date.now(),
                lastUpdated: Date.now(),
                isDraft: updateResult.isDraft || undefined,
                ...(updateResult.podcastIndexId ? { podcastIndexId: updateResult.podcastIndexId } : {}),
                ownerPubkey: nostrState.user!.pubkey,
                linkedAt: Date.now()
              };
              saveHostedFeedInfo(currentFeedGuid, claimedInfo);
              setHostedInfo(claimedInfo);
              setHostedUrl(buildHostedUrl(currentFeedGuid));
              setPendingToken(null);
              setLegacyHostedInfo(null);
              showDraftState(updateResult);
              if (updateResult.isDraft) {
                finish('Feed updated as draft!');
              } else if (feedHidden) {
                setPodcastIndexPending(true);
                setMessage({ type: 'success', text: 'Feed updated!' });
              } else if (updateResult.podcastIndexId) {
                setPodcastIndexPending(true);
                setMessage({ type: 'success', text: 'Feed updated! Podcast Index notified.' });
              } else {
                finish('Feed updated!');
              }
              break;
            }

            const hostedResult = outcome.result;
            if (shouldLinkNostr) {
              newInfo = {
                feedId: hostedResult.feedId,
                editToken: tokenToUse,
                createdAt: Date.now(),
                lastUpdated: Date.now(),
                ownerPubkey: nostrState.user!.pubkey,
                linkedAt: Date.now(),
                ...(hostedResult.isDraft && { isDraft: true })
              };
            } else {
              newInfo = {
                feedId: hostedResult.feedId,
                editToken: tokenToUse,
                createdAt: Date.now(),
                lastUpdated: Date.now(),
                ...(hostedResult.isDraft && { isDraft: true })
              };
            }
            saveHostedFeedInfo(currentFeedGuid, newInfo);
            setHostedInfo(newInfo);
            setHostedUrl(buildHostedUrl(hostedResult.feedId));
            setPendingToken(null);
            setLegacyHostedInfo(null);
            setTokenAcknowledged(false);

            if (isDraft) {
              setMessage({ type: 'success', text: 'Feed saved as draft! Podcast Index not notified.' });
            } else {
              // Build success message with PI result
              let successMsg = legacyHostedInfo
                ? (oldUrlFailed ? 'Feed migrated to new URL!' : 'Feed migrated to new URL and legacy URL updated!')
                : (shouldLinkNostr ? 'Feed created and linked to your Nostr identity!' : 'Feed created!');

              if (feedHidden) {
                setPodcastIndexPending(true);
              } else if (hostedResult.podcastIndexId) {
                setPodcastIndexPending(true);
                successMsg += ' Podcast Index notified.';
              }
              setMessage({ type: 'success', text: successMsg });
            }
          }
          break;
        }
      }
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Save failed' });
    } finally {
      setLoading(false);
      setProgress(null);
    }
  };

  const handleClose = () => {
    onClose();
  };

  // Link Nostr identity to existing feed
  const handleLinkNostr = async () => {
    if (!hostedInfo) return;

    setLinkingNostr(true);
    setMessage(null);

    try {
      const result = await linkNostrToFeed(hostedInfo.feedId, hostedInfo.editToken);

      // Update local storage with linked pubkey
      const updatedInfo = {
        ...hostedInfo,
        ownerPubkey: result.pubkey,
        linkedAt: Date.now()
      };
      saveHostedFeedInfo(currentFeedGuid, updatedInfo);
      setHostedInfo(updatedInfo);

      setMessage({ type: 'success', text: 'Nostr identity linked! You can now sign in to edit.' });
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Failed to link Nostr identity' });
    } finally {
      setLinkingNostr(false);
    }
  };

  // Send a Podping notification for the current feed URL
  const handleSendPodping = async () => {
    const url = podpingUrl.trim();
    if (!url) {
      setMessage({ type: 'error', text: 'Please enter a feed URL' });
      return;
    }

    setSendingPodping(true);
    setMessage(null);

    try {
      const medium = isPublisherMode ? undefined : isVideoMode ? 'video' : 'music';
      const body: { url: string; reason: string; medium?: string } = { url, reason: 'update' };
      if (medium) body.medium = medium;
      const response = await apiFetch('/api/podping', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({ error: response.statusText }));
        throw new Error(data.error || 'Podping failed');
      }
      setMessage({ type: 'success', text: 'Podping sent.' });
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Podping failed' });
    } finally {
      setSendingPodping(false);
    }
  };

  // Unpublish all Nostr Music tracks (NIP-09 deletion of kinds 36787 + 34139)
  const handleUnpublishNostrMusic = async () => {
    const confirmed = confirm('Delete all published Nostr Music events for this album? This cannot be undone.');
    if (!confirmed) return;

    setUnpublishingNostrMusic(true);
    setMessage(null);

    try {
      const result = await deleteNostrMusicTracks(album);
      setMessage({
        type: result.success ? 'success' : 'error',
        text: result.message
      });
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unpublish failed' });
    } finally {
      setUnpublishingNostrMusic(false);
    }
  };

  // Submit feed URL to Podcast Index
  const handleSubmitToPodcastIndex = async () => {
    if (!podcastIndexUrl.trim()) {
      setMessage({ type: 'error', text: 'Please enter a feed URL' });
      return;
    }

    const submitUrl = normalizeFeedUrl(podcastIndexUrl);
    const urlError = getFeedUrlError(submitUrl);
    if (urlError) {
      setMessage({ type: 'error', text: urlError });
      return;
    }

    setSubmittingToIndex(true);
    setMessage(null);

    try {
      // Confirm the URL actually resolves before handing it to PI — a broken entry
      // there sticks around as a permanently blank record while we report success.
      // Advisory, not a block: the latch makes a second click submit anyway.
      const force = podcastIndexBypassVerify;
      if (!force) {
        const check = await verifyFeedUrl(submitUrl);
        if (!check.ok) {
          setPodcastIndexVerifyWarning(check.warning);
          setPodcastIndexBypassVerify(true);
          return;
        }
      }
      setPodcastIndexVerifyWarning(null);

      const params = new URLSearchParams({ url: submitUrl });
      if (force) params.set('force', '1');
      const response = await apiFetch(`/api/pubnotify?${params}`);
      const data = await response.json();

      if (!response.ok) {
        // The server saw a block our own check missed. Arm the latch so the
        // button becomes "Submit anyway" rather than a dead end.
        if (isGuardRefusal(data)) {
          setPodcastIndexVerifyWarning(data.error);
          setPodcastIndexBypassVerify(true);
          return;
        }
        throw new Error(data.error || 'Failed to submit to Podcast Index');
      }

      // Generate search URL so user can view their feed on Podcast Index
      const searchUrl = `https://podcastindex.org/search?q=${encodeURIComponent(submitUrl)}`;
      setPodcastIndexPageUrl(data.podcastIndexUrl || searchUrl);
      setMessage({
        type: 'success',
        text: `Feed submitted! It may take a moment to appear in the index.${force ? FORCED_SUBMIT_NOTE : ''}`
      });
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Failed to submit to Podcast Index' });
    } finally {
      setSubmittingToIndex(false);
    }
  };

  // Which destinations are visible given login / publisher state.
  const isDestinationVisible = (value: SaveMode): boolean => {
    if (value === 'nostrMusic') return !isPublisherMode && isLoggedIn;
    if (value === 'nostr' || value === 'blossom') return isLoggedIn;
    return true;
  };
  const visibleDestinations = SAVE_DESTINATIONS.filter((d) => isDestinationVisible(d.value));
  const selectedDestination = SAVE_DESTINATIONS.find((d) => d.value === mode) ?? SAVE_DESTINATIONS[0];

  return (
    <>
      <ModalWrapper
        isOpen={true}
        onClose={handleClose}
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            Save Feed
            <span
              className="import-help-icon"
              onClick={() => setShowHelp(true)}
              role="button"
              aria-label="Show save type descriptions"
              title="Show save type descriptions"
            >
              i
            </span>
          </div>
        }
        footer={
          <>
            <button className="btn btn-secondary" onClick={handleClose}>Cancel</button>
            {mode === 'nostrMusic' && (
              <button
                className="btn btn-danger"
                onClick={handleUnpublishNostrMusic}
                disabled={unpublishingNostrMusic || loading}
                title="Delete all published Nostr Music events for this album"
              >
                {unpublishingNostrMusic ? 'Unpublishing…' : 'Unpublish (delete)'}
              </button>
            )}
            <button
              className="btn btn-primary"
              onClick={
                mode === 'podcastIndex'
                  ? handleSubmitToPodcastIndex
                  : mode === 'podping'
                    ? handleSendPodping
                    : handleSave
              }
              disabled={isButtonDisabled()}
            >
              {getButtonText()}
            </button>
          </>
        }
      >
          <div className="form-group" style={{ marginBottom: '16px' }}>
            <label className="form-label" id="save-dest-label">Save Destination</label>
            <div className="save-dest" ref={destRef}>
              <button
                type="button"
                className="save-dest-trigger"
                aria-haspopup="listbox"
                aria-expanded={destOpen}
                aria-labelledby="save-dest-label"
                onClick={() => (destOpen ? setDestOpen(false) : openDestMenu())}
                onKeyDown={(e) => { if (e.key === 'Escape') setDestOpen(false); }}
              >
                <span className="save-dest-trigger-text">
                  <span className="label">{selectedDestination.label}</span>
                  <span className="blurb">{selectedDestination.blurb}</span>
                </span>
                <span className="save-dest-caret" aria-hidden="true">▾</span>
              </button>
              {destOpen && destMenuPos && createPortal(
                <ul
                  ref={destMenuRef}
                  className="save-dest-menu"
                  role="listbox"
                  aria-labelledby="save-dest-label"
                  style={{ top: destMenuPos.top, bottom: destMenuPos.bottom, left: destMenuPos.left, width: destMenuPos.width, maxHeight: destMenuPos.maxHeight }}
                >
                  {visibleDestinations.map((d) => (
                    <li
                      key={d.value}
                      role="option"
                      aria-selected={d.value === mode}
                      tabIndex={0}
                      className={`save-dest-option${d.value === mode ? ' selected' : ''}`}
                      onClick={() => { setMode(d.value); setDestOpen(false); }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setMode(d.value); setDestOpen(false); }
                        else if (e.key === 'Escape') setDestOpen(false);
                      }}
                    >
                      <span className="save-dest-option-text">
                        <span className="label">{d.label}</span>
                        <span className="blurb">{d.blurb}</span>
                      </span>
                      {d.value === mode && <span className="save-dest-check" aria-hidden="true">✓</span>}
                    </li>
                  ))}
                </ul>,
                document.body
              )}
            </div>
          </div>

          <div className="nostr-album-preview">
            {isPublisherMode && publisherFeed ? (
              <>
                <h3>{publisherFeed.title || 'Untitled Publisher Feed'}</h3>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                  {publisherFeed.author || 'No publisher'} &bull; {publisherFeed.remoteItems.length} feed{publisherFeed.remoteItems.length !== 1 ? 's' : ''} in catalog
                </p>
              </>
            ) : (
              <>
                <h3>{album.title || (isVideoMode ? 'Untitled Video Feed' : 'Untitled Album')}</h3>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
                  {album.author || 'No author'} &bull; {album.tracks.length} {isVideoMode ? 'video' : 'track'}{album.tracks.length !== 1 ? 's' : ''}
                </p>
              </>
            )}
          </div>

          {mode === 'local' && (
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', marginTop: '16px' }}>
              {isTauri()
                ? 'Save to your computer. Feed data is automatically stored in your app data folder and persists even if browser data is cleared.'
                : 'Save to your browser\'s local storage. Data persists until you clear browser data.'}
            </p>
          )}
          {mode === 'download' && (
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', marginTop: '16px' }}>
              Download the RSS feed as an XML file to your computer. Already on your server? {REUPLOAD_NOTE}
            </p>
          )}
          {mode === 'clipboard' && (
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', marginTop: '16px' }}>
              Copy the RSS XML to your clipboard for pasting elsewhere.
            </p>
          )}
          {mode === 'podping' && (
            <div style={{ marginTop: '16px' }}>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', marginBottom: '12px' }}>
                Broadcast a feed-update notification via Podping/Hive so indexers (Podcast Index, Fountain, etc.) re-crawl the feed.
              </p>
              <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.875rem' }}>
                Feed URL
              </label>
              <input
                type="text"
                value={podpingUrl}
                onChange={(e) => setPodpingUrl(e.target.value)}
                placeholder="https://example.com/feed.xml"
                style={{
                  width: '100%',
                  padding: '8px 12px',
                  borderRadius: '4px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-secondary)',
                  color: 'var(--text-primary)',
                  fontSize: '0.875rem'
                }}
              />
            </div>
          )}
          {mode === 'nostr' && (
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', marginTop: '16px' }}>
              Publish your feed to Nostr relays. Load it later on any device with your Nostr key.
            </p>
          )}
          {mode === 'nostrMusic' && (
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', marginTop: '16px' }}>
              Publish tracks and playlist to Nostr (kinds 36787 + 34139). Compatible with Nostr music clients.
            </p>
          )}
          {mode === 'blossom' && (
            <div style={{ marginTop: '16px' }}>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', marginBottom: '12px' }}>
                Upload your RSS feed to a Blossom server. Get a permanent MSP-hosted URL for podcast apps that always resolves to your latest upload.
              </p>
              <div style={{ padding: '12px', backgroundColor: 'var(--bg-tertiary)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.875rem' }}>
                  Blossom Server URL
                </label>
                <input
                  type="text"
                  value={blossomServer}
                  onChange={(e) => setBlossomServer(e.target.value)}
                  placeholder="https://blossom.example.com"
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    borderRadius: '4px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-secondary)',
                    color: 'var(--text-primary)',
                    fontSize: '0.875rem'
                  }}
                />
              </div>
              {feedUrl && (
                <div style={{ marginTop: '12px' }}>
                  <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                    Direct Blossom URL (changes with each update)
                  </label>
                  <input
                    type="text"
                    value={feedUrl}
                    readOnly
                    onClick={(e) => (e.target as HTMLInputElement).select()}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: '4px',
                      border: '1px solid var(--border)',
                      backgroundColor: 'var(--bg-tertiary)',
                      color: 'var(--text-primary)',
                      fontSize: '0.75rem',
                      fontFamily: 'monospace'
                    }}
                  />
                </div>
              )}
              {stableUrl && (
                <div style={{ marginTop: '16px', padding: '12px', backgroundColor: 'var(--bg-tertiary)', borderRadius: '8px', border: '1px solid var(--success)' }}>
                  <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.875rem', fontWeight: 600, color: 'var(--success)' }}>
                    Stable Feed URL (for podcast apps)
                  </label>
                  <input
                    type="text"
                    value={stableUrl}
                    readOnly
                    onClick={(e) => (e.target as HTMLInputElement).select()}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: '4px',
                      border: '1px solid var(--success)',
                      backgroundColor: 'var(--bg-secondary)',
                      color: 'var(--text-primary)',
                      fontSize: '0.75rem',
                      fontFamily: 'monospace'
                    }}
                  />
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.75rem', marginTop: '8px', marginBottom: '8px' }}>
                    Use this URL in Apple Podcasts, Spotify, etc. It always points to the latest version.
                  </p>
                  <button
                    className="btn btn-primary"
                    onClick={() => {
                      navigator.clipboard.writeText(stableUrl);
                      setMessage({ type: 'success', text: 'Stable URL copied to clipboard' });
                    }}
                  >
                    Copy Stable URL
                  </button>
                </div>
              )}
            </div>
          )}
          {mode === 'hosted' && (
            <div style={{ marginTop: '16px' }}>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', marginBottom: '12px' }}>
                {hostedInfo
                  ? 'Your feed is already hosted. Click Save to update it with your latest changes.'
                  : legacyHostedInfo
                    ? 'Your feed URL will be migrated to match the Podcast GUID. Both old and new URLs will be updated.'
                    : pendingToken
                      ? 'Save your edit token before uploading!'
                      : 'Host your RSS feed on MSP. No account required - just save your edit token!'}
              </p>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.875rem', marginTop: '12px' }}>
                <input
                  type="checkbox"
                  checked={isDraft}
                  disabled={restoreLoading}
                  onChange={(e) => { setIsDraft(e.target.checked); setDraftChosen(true); }}
                  style={{ width: '16px', height: '16px' }}
                />
                <span>Draft mode — host feed without notifying Podcast Index or sending podping</span>
              </label>
              {legacyHostedInfo && !hostedInfo && (
                <div style={{ marginTop: '12px', padding: '12px', backgroundColor: 'rgba(59, 130, 246, 0.1)', borderRadius: '8px', border: '1px solid rgba(59, 130, 246, 0.3)' }}>
                  <p style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: '8px' }}>
                    <strong style={{ color: '#3b82f6' }}>Feed Migration</strong>
                  </p>
                  <p style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                    Old URL: <code style={{ fontSize: '0.65rem' }}>{buildHostedUrl(legacyHostedInfo.feedId)}</code>
                  </p>
                  <p style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                    New URL: <code style={{ fontSize: '0.65rem' }}>{buildHostedUrl(currentFeedGuid)}</code>
                  </p>
                </div>
              )}
              {oldUrlFailure && (
                <OldUrlNotice feedId={oldUrlFailure.info.feedId} reason={oldUrlFailure.reason} busy={hostedBusy} onRetry={handleRetryOldUrl} />
              )}
              {pendingToken && !hostedInfo && !legacyHostedInfo && (
                <div style={{ marginTop: '16px', padding: '12px', backgroundColor: 'var(--bg-tertiary)', borderRadius: '8px', border: '1px solid var(--warning, #f59e0b)' }}>
                  <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.875rem', fontWeight: 600, color: 'var(--warning, #f59e0b)' }}>
                    {isLoggedIn ? 'Backup Token (save this!)' : 'Edit Token (save this!)'}
                  </label>
                  <input
                    type="text"
                    value={pendingToken}
                    readOnly
                    onClick={(e) => (e.target as HTMLInputElement).select()}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: '4px',
                      border: '1px solid var(--warning, #f59e0b)',
                      backgroundColor: 'var(--bg-secondary)',
                      color: 'var(--text-primary)',
                      fontSize: '0.75rem',
                      fontFamily: 'monospace'
                    }}
                  />
                  <p style={{ color: 'var(--warning, #f59e0b)', fontSize: '0.75rem', marginTop: '8px', marginBottom: '12px' }}>
                    You need this token to edit your feed later. Save it somewhere safe!
                  </p>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
                    <button
                      className="btn btn-secondary"
                      onClick={() => {
                        navigator.clipboard.writeText(pendingToken);
                        setMessage({ type: 'success', text: 'Token copied to clipboard' });
                      }}
                    >
                      Copy Token
                    </button>
                    <button
                      className="btn btn-secondary"
                      onClick={async () => {
                        if (await saveTokenFile(currentFeedGuid, pendingToken)) setMessage({ type: 'success', text: 'Backup file saved' });
                      }}
                    >
                      Download Backup
                    </button>
                  </div>
                  <label style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    cursor: 'pointer',
                    fontSize: '0.75rem',
                    color: 'var(--text-primary)',
                    padding: '8px',
                    backgroundColor: tokenAcknowledged ? 'rgba(16, 185, 129, 0.1)' : 'transparent',
                    borderRadius: '4px',
                    border: tokenAcknowledged ? '1px solid var(--success, #10b981)' : '1px solid var(--border-color)'
                  }}>
                    <input
                      type="checkbox"
                      checked={tokenAcknowledged}
                      onChange={(e) => setTokenAcknowledged(e.target.checked)}
                      style={{ width: '16px', height: '16px' }}
                    />
                    <span>I have saved my edit token</span>
                  </label>
                  <button
                    className="btn btn-secondary"
                    style={{ fontSize: '0.75rem', padding: '6px 12px', marginTop: '12px', width: '100%' }}
                    onClick={() => {
                      setPendingToken(null);
                      setTokenAcknowledged(false);
                      setShowRestore(true);
                    }}
                    disabled={hostedBusy}
                  >
                    Already have a token? Restore existing feed
                  </button>
                </div>
              )}
              {hostedUrl && (
                <div style={{ marginTop: '16px', padding: '12px', backgroundColor: 'var(--bg-tertiary)', borderRadius: '8px', border: '1px solid var(--success)' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px', fontSize: '0.875rem', fontWeight: 600, color: 'var(--success)' }}>
                    Your Feed URL
                    {isNostrLinked && (
                      <span style={{ fontSize: '0.7rem', padding: '2px 6px', backgroundColor: 'rgba(139, 92, 246, 0.2)', color: '#a78bfa', borderRadius: '4px' }}>
                        Linked to Nostr
                      </span>
                    )}
                    {hostedInfo?.isDraft && (
                      <span style={{ fontSize: '0.7rem', padding: '2px 6px', backgroundColor: 'rgba(245, 158, 11, 0.2)', color: '#f59e0b', borderRadius: '4px' }}>
                        DRAFT
                      </span>
                    )}
                  </label>
                  <input
                    type="text"
                    value={hostedUrl}
                    readOnly
                    onClick={(e) => (e.target as HTMLInputElement).select()}
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: '4px',
                      border: '1px solid var(--success)',
                      backgroundColor: 'var(--bg-secondary)',
                      color: 'var(--text-primary)',
                      fontSize: '0.75rem',
                      fontFamily: 'monospace'
                    }}
                  />
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.75rem', marginTop: '8px', marginBottom: '8px' }}>
                    Use this URL in Apple Podcasts, Spotify, etc. It always points to the latest version.
                  </p>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      className="btn btn-primary"
                      onClick={() => {
                        navigator.clipboard.writeText(hostedUrl);
                        setMessage({ type: 'success', text: 'Feed URL copied to clipboard' });
                      }}
                    >
                      Copy URL
                    </button>
                    {!(askUnlink && tokenToLose) && (
                      <button
                        className="btn btn-secondary"
                        style={{ fontSize: '0.75rem' }}
                        onClick={() => (tokenToLose ? setAskUnlink(true) : handleUnlink())}
                        disabled={hostedBusy}
                      >
                        Unlink
                      </button>
                    )}
                  </div>
                  {askUnlink && tokenToLose && (
                    <UnlinkQuestion
                      accountOwnsIt={accountOwnsIt}
                      busy={hostedBusy}
                      onSaveToken={() => saveTokenFile(tokenToLose.feedId, tokenToLose.editToken)}
                      onUnlink={handleUnlink}
                      onKeep={() => setAskUnlink(false)}
                    />
                  )}
                  {(podcastIndexPageUrl || podcastIndexPending) && (
                    <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px solid var(--border-color)' }}>
                      <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                        Podcast Index
                      </label>
                      {/* A hidden feed gets one notice instead: there is nothing to wait for. */}
                      {feedHidden ? (
                        <p style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', margin: 0 }}>
                          Listing is set to hidden, so MSP did not ask Podcast Index to add this
                          feed. Apple Podcasts and Podcast Index stop listing it the next time they
                          read it. The URL above still works in any podcast app.
                        </p>
                      ) : podcastIndexPageUrl ? (
                        <a
                          href={podcastIndexPageUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ fontSize: '0.875rem', color: '#3b82f6', wordBreak: 'break-all' }}
                        >
                          {podcastIndexPageUrl}
                        </a>
                      ) : (
                        <p style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', margin: 0 }}>
                          Feed submitted to Podcast Index. It may take a few minutes to appear.
                          <br />
                          <a
                            href={`https://podcastindex.org/search?q=${encodeURIComponent(hostedUrl || '')}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ color: '#3b82f6' }}
                          >
                            Check status or add manually →
                          </a>
                        </p>
                      )}
                    </div>
                  )}
                  {/* Link Nostr button for existing feeds without Nostr link */}
                  {isLoggedIn && hostedInfo && !isNostrLinked && (
                    <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px solid var(--border-color)' }}>
                      <p style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: '8px' }}>
                        Link your Nostr identity to manage this feed without needing the token.
                      </p>
                      <button
                        className="btn btn-secondary"
                        style={{ fontSize: '0.75rem' }}
                        onClick={handleLinkNostr}
                        disabled={linkingNostr}
                      >
                        {linkingNostr ? 'Linking...' : 'Link Nostr Identity'}
                      </button>
                    </div>
                  )}
                </div>
              )}
              {!hostedInfo && !pendingToken && !legacyHostedInfo && (
                <div style={{ marginTop: '12px' }}>
                  <p style={{ color: 'var(--warning, #f59e0b)', fontSize: '0.75rem', padding: '8px', backgroundColor: 'var(--bg-tertiary)', borderRadius: '4px', marginBottom: '12px' }}>
                    {isTauri()
                      ? 'Your edit token will be saved on this computer. It\'s still recommended to save your token as a backup.'
                      : 'Your edit token will be saved in this browser. If you clear browser data, you won\'t be able to update this feed.'}
                  </p>
                  {!showRestore ? (
                    <button
                      className="btn btn-secondary"
                      style={{ fontSize: '0.75rem', padding: '6px 12px' }}
                      onClick={() => setShowRestore(true)}
                    >
                      Have a token? Restore existing feed
                    </button>
                  ) : (
                    <div style={{ padding: '12px', backgroundColor: 'var(--bg-tertiary)', borderRadius: '8px', border: '1px solid var(--border)' }}>
                      {/* Upload backup file - primary option */}
                      <label
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          padding: '20px',
                          marginBottom: '12px',
                          border: '2px dashed var(--border-color)',
                          borderRadius: '8px',
                          backgroundColor: 'var(--bg-secondary)',
                          cursor: 'pointer',
                          transition: 'border-color 0.2s'
                        }}
                      >
                        <span style={{ fontSize: '1.5rem', marginBottom: '8px' }}>📁</span>
                        <span style={{ fontSize: '0.875rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                          Upload Backup File
                        </span>
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
                          Drop your .json backup file here or click to browse
                        </span>
                        <input
                          type="file"
                          accept=".json"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const reader = new FileReader();
                            reader.onload = (event) => {
                              try {
                                const json = JSON.parse(event.target?.result as string);
                                // Support both old and new format
                                const feedId = json.feedId || json.feed_id || json.msp_hosted_feed_backup?.feed_id;
                                const token = json.editToken || json.edit_token || json.msp_hosted_feed_backup?.edit_token;
                                if (feedId && token) {
                                  setRestoreFeedId(feedId);
                                  setRestoreToken(token);
                                  setMessage({ type: 'success', text: 'Backup file loaded! Click "Link Credentials" to restore.' });
                                } else {
                                  setMessage({ type: 'error', text: 'Invalid backup file format' });
                                }
                              } catch {
                                setMessage({ type: 'error', text: 'Could not parse backup file' });
                              }
                            };
                            reader.readAsText(file);
                            e.target.value = '';
                          }}
                          style={{ display: 'none' }}
                        />
                      </label>

                      {/* Divider */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', margin: '12px 0' }}>
                        <div style={{ flex: 1, height: '1px', backgroundColor: 'var(--border-color)' }} />
                        <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>OR ENTER MANUALLY</span>
                        <div style={{ flex: 1, height: '1px', backgroundColor: 'var(--border-color)' }} />
                      </div>

                      {/* Manual entry fields */}
                      <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                        Feed ID
                      </label>
                      <input
                        type="text"
                        value={restoreFeedId}
                        onChange={(e) => setRestoreFeedId(e.target.value)}
                        placeholder="e.g. 95761582-a064-4430-8192-4571d8d3715b"
                        style={{
                          width: '100%',
                          padding: '8px 12px',
                          borderRadius: '4px',
                          border: '1px solid var(--border)',
                          backgroundColor: 'var(--bg-secondary)',
                          color: 'var(--text-primary)',
                          fontSize: '0.75rem',
                          fontFamily: 'monospace',
                          marginBottom: '8px'
                        }}
                      />
                      <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                        Edit Token
                      </label>
                      <input
                        type="text"
                        value={restoreToken}
                        onChange={(e) => setRestoreToken(e.target.value)}
                        placeholder="Your saved edit token"
                        style={{
                          width: '100%',
                          padding: '8px 12px',
                          borderRadius: '4px',
                          border: '1px solid var(--border)',
                          backgroundColor: 'var(--bg-secondary)',
                          color: 'var(--text-primary)',
                          fontSize: '0.75rem',
                          fontFamily: 'monospace',
                          marginBottom: '12px'
                        }}
                      />
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <button
                          className="btn btn-primary"
                          style={{ fontSize: '0.75rem', padding: '6px 12px' }}
                          onClick={handleRestore}
                          disabled={restoreLoading}
                        >
                          {restoreLoading ? 'Loading...' : 'Link Credentials'}
                        </button>
                        <button
                          className="btn btn-secondary"
                          style={{ fontSize: '0.75rem', padding: '6px 12px' }}
                          onClick={handleImportAndRestore}
                          disabled={restoreLoading}
                        >
                          Import & Link
                        </button>
                        <button
                          className="btn btn-secondary"
                          style={{ fontSize: '0.75rem', padding: '6px 12px' }}
                          onClick={() => {
                            setShowRestore(false);
                            setRestoreFeedId('');
                            setRestoreToken('');
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                      <p style={{ color: 'var(--text-secondary)', fontSize: '0.7rem', marginTop: '8px' }}>
                        <strong>Link Credentials</strong>: Links this feed to its copy on MSP. Changes neither of them<br />
                        <strong>Import & Link</strong>: Fetches feed content and loads it into the editor
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {mode === 'podcastIndex' && (
            <div style={{ marginTop: '16px' }}>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', marginBottom: '12px' }}>
                Notify Podcast Index about your feed so apps like Fountain, Castamatic, and others can find it.
              </p>
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                  Feed URL
                </label>
                <input
                  type="text"
                  value={podcastIndexUrl}
                  onChange={(e) => {
                    setPodcastIndexUrl(normalizeFeedUrl(e.target.value));
                    setPodcastIndexBypassVerify(false);
                    setPodcastIndexVerifyWarning(null);
                  }}
                  placeholder="https://example.com/feed.xml"
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    borderRadius: '4px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-secondary)',
                    color: 'var(--text-primary)',
                    fontSize: '0.875rem',
                    fontFamily: 'monospace'
                  }}
                />
              </div>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.75rem', marginBottom: '12px' }}>
                Use this to submit a new feed or notify Podcast Index that an existing feed has been updated.
              </p>
              {podcastIndexVerifyWarning && (
                <p style={{ color: 'var(--warning-color, #f59e0b)', fontSize: '0.75rem', marginBottom: '12px' }}>
                  {podcastIndexVerifyWarning} Click Submit again to submit anyway.
                </p>
              )}
              {podcastIndexPageUrl && (
                <div style={{
                  marginBottom: '12px',
                  padding: '12px',
                  backgroundColor: 'rgba(16, 185, 129, 0.1)',
                  borderRadius: '8px',
                  border: '1px solid var(--success)'
                }}>
                  <label style={{ display: 'block', marginBottom: '4px', fontSize: '0.75rem', fontWeight: 600, color: 'var(--success)' }}>
                    View on Podcast Index
                  </label>
                  <a
                    href={podcastIndexPageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ fontSize: '0.875rem', color: '#3b82f6', wordBreak: 'break-all' }}
                  >
                    {podcastIndexPageUrl}
                  </a>
                </div>
              )}
              <a
                href="https://podcastindex.org/add"
                target="_blank"
                rel="noopener noreferrer"
                style={{ fontSize: '0.75rem', color: '#3b82f6' }}
              >
                Add feed manually on podcastindex.org →
              </a>
            </div>
          )}

          {progress && (
            <div style={{ marginTop: '12px', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
              {progress.phase === 'tracks'
                ? `Publishing track ${progress.current} of ${progress.total}: ${progress.trackTitle}`
                : `Publishing playlist: ${progress.trackTitle}`
              }
            </div>
          )}

          {message && (
            <div role={message.type === 'error' ? 'alert' : 'status'} style={{
              color: message.type === 'error' ? 'var(--error)' : 'var(--success)',
              marginTop: '12px',
              fontSize: '0.875rem'
            }}>
              {message.text}
            </div>
          )}
        </ModalWrapper>

      {showHelp && (
        <ModalWrapper
          isOpen={showHelp}
          onClose={() => setShowHelp(false)}
          title="Save Types"
          className="import-help-modal"
          style={{ zIndex: 1001 }}
          footer={
            <button className="btn btn-primary" onClick={() => setShowHelp(false)}>Got it</button>
          }
        >
          <ul className="import-help-list">
                <li><strong>{isTauri() ? 'Save to Computer' : 'Local Storage'}</strong> - {isTauri() ? 'Save to your computer. Feed data is automatically stored in your app data folder and persists even if browser data is cleared.' : 'Save to your browser\'s local storage. Data persists until you clear browser data.'}</li>
                <li><strong>Download XML</strong> - Download the RSS feed as an XML file to your computer.</li>
                <li><strong>Copy to Clipboard</strong> - Copy the RSS XML to your clipboard for pasting elsewhere.</li>
                <li><strong>Host on MSP</strong> - Host your feed on MSP servers. Get a permanent URL for your RSS feed to use in any app. Enable "Draft mode" to host without notifying Podcast Index or sending a podping.{isLoggedIn && ' You can link your Nostr identity to edit from any device without needing the token.'}</li>
                <li><strong>Submit to Podcast Index</strong> - Notify Podcast Index about your feed URL so podcast apps can discover it. Use this for new feeds or to notify them of updates.</li>
                <li><strong>Send Podping</strong> - Broadcast a feed-update notification via Podping/Hive so indexers (Podcast Index, Fountain, etc.) re-crawl the feed.</li>
                <li><strong>Save RSS feed to Nostr</strong> - Stores the entire RSS XML inside a Nostr event (kind 30054) so you can load it later on any device with your Nostr key. Personal sync only — not subscribable by podcast apps (requires login).</li>
                <li><strong>Publish to Nostr Music</strong> - Publishes each track (kind 36787) and the playlist (kind 34139) so native Nostr music clients can stream the album (requires login).</li>
                <li><strong>Publish RSS feed to a Blossom server</strong> - Uploads the RSS file to a Blossom server and registers a Nostr pointer (kind 1063) for it, plus a stable MSP URL that always resolves to your latest upload (requires login).</li>
              </ul>
            </ModalWrapper>
      )}
    </>
  );
}
