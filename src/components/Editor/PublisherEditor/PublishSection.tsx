import { useState, useEffect } from 'react';
import type { PublisherFeed } from '../../../types/feed';
import { Section } from '../../Section';
import { FieldNameContext } from '../../fieldName';
import { InfoIcon } from '../../InfoIcon';
import { LiveStatus } from '../../LiveStatus';
import { useNostr } from '../../../store/nostrStore';
import { useFeed } from '../../../store/feedStore';
import { useExperimental } from '../../../store/experimentalStore';
import {
  publishPublisherFeed,
  getPublishStatus,
  linkedAfterPublish,
  summarizeCatalogUpdates,
  catalogResultTone,
  type PublishProgress,
  type PublishResult
} from '../../../utils/publisherPublish';
import { isMspHosted } from '../../../utils/publisherControl';
import type { LinkBackState } from './useLinkBackStatus';
import { downloadHostedFeedBackup, type HostedFeedInfo } from '../../../utils/hostedFeed';
import { publisherStorage } from '../../../utils/storage';

interface PublishSectionProps {
  publisherFeed: PublisherFeed;
  linkBack: LinkBackState;
}

type StepStatus = 'pending' | 'in-progress' | 'complete' | 'error' | 'skipped';

interface StepState {
  hosting: StepStatus;
  notifying: StepStatus;
  updatingCatalog: StepStatus;
}

export function PublishSection({ publisherFeed, linkBack }: PublishSectionProps) {
  const { state: nostrState } = useNostr();
  const { dispatch } = useFeed();
  const { showBeta } = useExperimental();
  const isLoggedIn = nostrState.isLoggedIn;

  // Publish state
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishResult, setPublishResult] = useState<PublishResult | null>(null);
  const [progress, setProgress] = useState<PublishProgress | null>(null);
  const [stepStates, setStepStates] = useState<StepState>({
    hosting: 'pending',
    notifying: 'pending',
    updatingCatalog: 'pending'
  });

  // Options
  const [updateCatalogFeeds, setUpdateCatalogFeeds] = useState(true);

  // Token acknowledgment (for first-time publish)
  const [tokenAcknowledged, setTokenAcknowledged] = useState(false);
  const [pendingHostedInfo, setPendingHostedInfo] = useState<HostedFeedInfo | null>(null);

  // Current status — a synchronous localStorage read keyed on the guid, so it is
  // computed during render rather than mirrored into state by an effect. A
  // successful publish writes localStorage and then sets publishResult/isPublishing,
  // and that re-render re-reads it here; no explicit refresh is needed.
  // Deliberately not a remount `key` on this component either: podcastGuid is an
  // editable text input, so keying on it would tear down mid-publish state
  // (tokenAcknowledged, isPublishing, progress) on every keystroke.
  const status = getPublishStatus(publisherFeed.podcastGuid);

  const isPublished = status.isPublished;
  const feedUrl = status.feedUrl;
  const hostedInfo = status.hostedInfo;
  const isNostrLinked = hostedInfo?.ownerPubkey && nostrState.user?.pubkey === hostedInfo.ownerPubkey;

  // Check if we have enough info to publish
  const canPublish = publisherFeed.podcastGuid && publisherFeed.title;

  // Update step states based on progress.
  useEffect(() => {
    if (!progress) return;

    // Genuinely an accumulator over a progress event stream, not derived state:
    // the 'error' branch below deliberately preserves whatever the previous steps
    // reached, so this cannot be recomputed from the current `progress` alone.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStepStates(prev => {
      const newState = { ...prev };

      switch (progress.step) {
        case 'hosting':
          newState.hosting = 'in-progress';
          break;
        case 'notifying':
          newState.hosting = 'complete';
          newState.notifying = 'in-progress';
          break;
        case 'updating-catalog':
          newState.hosting = 'complete';
          newState.notifying = 'complete';
          newState.updatingCatalog = 'in-progress';
          break;
        case 'complete':
          newState.hosting = 'complete';
          newState.notifying = 'complete';
          newState.updatingCatalog = updateCatalogFeeds && publisherFeed.remoteItems.length > 0 ? 'complete' : 'skipped';
          break;
        case 'error':
          // Keep current states, error will be shown separately
          break;
      }

      return newState;
    });
  }, [progress, updateCatalogFeeds, publisherFeed.remoteItems.length]);

  const handlePublish = async () => {
    // For first-time publish without Nostr, require token acknowledgment
    if (!isPublished && !isLoggedIn && !tokenAcknowledged) {
      return;
    }

    // Save to local storage first
    publisherStorage.save(publisherFeed);

    setIsPublishing(true);
    setPublishResult(null);
    setStepStates({
      hosting: 'pending',
      notifying: 'pending',
      updatingCatalog: 'pending'
    });

    // The step that was reached: `progress` in this closure is the one before the press.
    let currentStep: PublishProgress['step'] | undefined;
    const result = await publishPublisherFeed(publisherFeed, {
      hostCatalogFeeds: false,
      updateCatalogFeeds: updateCatalogFeeds && publisherFeed.remoteItems.length > 0,
      linkNostr: isLoggedIn,
      nostrPubkey: nostrState.user?.pubkey,
      addParty: showBeta,
      onProgress: next => { currentStep = next.step; setProgress(next); }
    });

    setPublishResult(result);
    setIsPublishing(false);

    if (result.success) {
      // If this was a first-time publish, store the hosted info for token display
      if (!isPublished && result.hostedInfo) {
        setPendingHostedInfo(result.hostedInfo);
      }

      // Before the re-dispatch below, whose automatic re-check would otherwise
      // re-read these albums and could get the pre-publish copy from the blob CDN.
      linkBack.markLinked(linkedAfterPublish(
        result.catalogUpdateResults ?? [],
        (result.updatedPublisherFeed ?? publisherFeed).remoteItems
      ));

      // Update the publisher feed in the store with new catalog URLs
      if (result.updatedPublisherFeed) {
        dispatch({ type: 'SET_PUBLISHER_FEED', payload: result.updatedPublisherFeed });
      }
    } else {
      // Set error state on the current step
      setStepStates(prev => ({
        ...prev,
        ...(currentStep === 'hosting' && { hosting: 'error' }),
        ...(currentStep === 'notifying' && { notifying: 'error' }),
        ...(currentStep === 'updating-catalog' && { updatingCatalog: 'error' })
      }));
    }
  };

  const getStepIcon = (status: StepStatus) => {
    switch (status) {
      case 'pending': return <span style={{ color: 'var(--text-secondary)' }}>○</span>;
      case 'in-progress': return <span style={{ color: 'var(--primary-color)' }}>◐</span>;
      case 'complete': return <span style={{ color: 'var(--success-color)' }}>✓</span>;
      case 'error': return <span style={{ color: 'var(--danger-color)' }}>✗</span>;
      case 'skipped': return <span style={{ color: 'var(--text-secondary)' }}>–</span>;
    }
  };

  const getCatalogUpdateSummary = () =>
    publishResult?.catalogUpdateResults ? summarizeCatalogUpdates(publishResult.catalogUpdateResults) : 'Complete';

  // Only MSP-hosted albums can be written here; the others are skipped.
  const mspAlbumCount = publisherFeed.remoteItems.filter(item => isMspHosted(item.feedUrl ?? '')).length;

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
  };

  // Show token save UI for first-time publish when not logged in
  const showTokenSaveUI = !isPublished && !isLoggedIn && !tokenAcknowledged;
  // Only beside the feed it belongs to: another feed can be open by now.
  const showNewTokenInfo = pendingHostedInfo?.feedId === publisherFeed.podcastGuid && !isLoggedIn;

  return (
    <Section title="Publish on MSP" icon="&#128640;">
      <p style={{ color: 'var(--text-secondary)', marginBottom: '16px', fontSize: '14px' }}>
        {isPublished
          ? 'Your publisher feed is hosted on MSP. Click Update to push your latest changes.'
          : 'Host your publisher feed on MSP, notify Podcast Index, and optionally update your catalog feeds with publisher references.'}
      </p>

      {/* Progress Steps */}
      <div style={{
        border: '1px solid var(--border-color)',
        borderRadius: '8px',
        overflow: 'hidden',
        marginBottom: '16px'
      }}>
        {/* Step 1: Host Publisher Feed on MSP */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          padding: '12px 16px',
          borderBottom: '1px solid var(--border-color)',
          backgroundColor: stepStates.hosting === 'in-progress' ? 'var(--bg-secondary)' : 'transparent'
        }}>
          <span style={{ width: '24px', fontSize: '16px' }}>{getStepIcon(stepStates.hosting)}</span>
          <span style={{ flex: 1, fontWeight: 500 }}>Host publisher feed</span>
          <span style={{
            fontSize: '13px',
            color: stepStates.hosting === 'complete' ? 'var(--success-color)' :
              stepStates.hosting === 'error' ? 'var(--danger-color)' :
                'var(--text-secondary)'
          }}>
            {stepStates.hosting === 'pending' ? 'Not started' :
              stepStates.hosting === 'in-progress' ? (isPublished ? 'Updating...' : 'Creating...') :
              stepStates.hosting === 'complete' ? 'Complete' : 'Failed'}
          </span>
        </div>

        {/* Step 2: Notify Podcast Index */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          padding: '12px 16px',
          borderBottom: '1px solid var(--border-color)',
          backgroundColor: stepStates.notifying === 'in-progress' ? 'var(--bg-secondary)' : 'transparent'
        }}>
          <span style={{ width: '24px', fontSize: '16px' }}>{getStepIcon(stepStates.notifying)}</span>
          <span style={{ flex: 1, fontWeight: 500 }}>Notify Podcast Index</span>
          <span style={{
            fontSize: '13px',
            color: stepStates.notifying === 'complete'
              ? (publishResult?.piStatus === 'failed' ? 'var(--danger-color)' : 'var(--success-color)')
              : stepStates.notifying === 'error' ? 'var(--danger-color)'
              : 'var(--text-secondary)'
          }}>
            {stepStates.notifying === 'pending' ? 'Not started' :
              stepStates.notifying === 'in-progress' ? 'Notifying...' :
              stepStates.notifying === 'complete'
                ? (publishResult?.piStatus === 'indexed' ? 'Indexed'
                   : publishResult?.piStatus === 'failed' ? 'Failed'
                   : 'Notified')
                : 'Failed'}
          </span>
        </div>

        {/* Step 3: Update Catalog Feeds with Publisher Reference */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          padding: '12px 16px',
          backgroundColor: stepStates.updatingCatalog === 'in-progress' ? 'var(--bg-secondary)' : 'transparent',
          opacity: publisherFeed.remoteItems.length === 0 ? 0.5 : 1
        }}>
          <span style={{ width: '24px', fontSize: '16px' }}>{getStepIcon(stepStates.updatingCatalog)}</span>
          <span style={{ flex: 1, fontWeight: 500 }}>
            Add publisher references
            {mspAlbumCount > 0 && (
              <span style={{ color: 'var(--text-secondary)', fontWeight: 400 }}>
                {' '}({mspAlbumCount} on MSP)
              </span>
            )}
          </span>
          <span style={{
            fontSize: '13px',
            color: stepStates.updatingCatalog === 'complete' ? 'var(--success-color)' :
              stepStates.updatingCatalog === 'error' ? 'var(--danger-color)' :
                'var(--text-secondary)'
          }}>
            {publisherFeed.remoteItems.length === 0 ? 'No feeds' :
              stepStates.updatingCatalog === 'in-progress' ? (progress?.catalogProgress
                ? `${progress.catalogProgress.current}/${progress.catalogProgress.total}`
                : 'Processing...') :
              stepStates.updatingCatalog === 'complete' ? getCatalogUpdateSummary() :
              stepStates.updatingCatalog === 'error' ? 'Failed' :
              stepStates.updatingCatalog === 'skipped' ? 'Skipped' : 'Not started'}
          </span>
        </div>
      </div>

      {/* Options */}
      {!isPublishing && (
        <div style={{ marginBottom: '16px' }}>
          {publisherFeed.remoteItems.length > 0 && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              marginBottom: '8px',
              fontSize: '14px'
            }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={updateCatalogFeeds}
                  onChange={(e) => setUpdateCatalogFeeds(e.target.checked)}
                  style={{ width: '16px', height: '16px' }}
                />
                <span id="publisher-references-label">Add publisher references to catalog feeds</span>
              </label>
              <FieldNameContext.Provider value="publisher-references-label">
                <InfoIcon text="Adds a <podcast:publisher> tag to each catalog feed, linking them back to this publisher feed. MSP-hosted feeds you own are updated automatically. Other feeds are skipped: get their new version from Download Catalog and upload it to their host." />
              </FieldNameContext.Provider>
            </div>
          )}

        </div>
      )}

      {/* Token Save Warning (first-time publish without Nostr) */}
      {showTokenSaveUI && (
        <div style={{
          marginBottom: '16px',
          padding: '12px',
          backgroundColor: 'var(--bg-tertiary)',
          borderRadius: '8px',
          border: '1px solid var(--warning-color, #f59e0b)'
        }}>
          <p style={{
            fontSize: '14px',
            fontWeight: 600,
            color: 'var(--warning-color, #f59e0b)',
            marginBottom: '8px'
          }}>
            Important: Save your edit token
          </p>
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '12px' }}>
            You'll need an edit token to update this feed later. The token will be shown after publishing.
            Make sure to save it somewhere safe!
          </p>
          <label style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            cursor: 'pointer',
            fontSize: '14px',
            padding: '8px',
            backgroundColor: tokenAcknowledged ? 'rgba(16, 185, 129, 0.1)' : 'transparent',
            borderRadius: '4px',
            border: tokenAcknowledged ? '1px solid var(--success-color)' : '1px solid var(--border-color)'
          }}>
            <input
              type="checkbox"
              checked={tokenAcknowledged}
              onChange={(e) => setTokenAcknowledged(e.target.checked)}
              style={{ width: '16px', height: '16px' }}
            />
            <span>I understand I need to save my edit token</span>
          </label>
        </div>
      )}

      {/* Show new token after first publish */}
      {showNewTokenInfo && (
        <div style={{
          marginBottom: '16px',
          padding: '12px',
          backgroundColor: 'var(--bg-tertiary)',
          borderRadius: '8px',
          border: '1px solid var(--warning-color, #f59e0b)'
        }}>
          <p style={{
            fontSize: '14px',
            fontWeight: 600,
            color: 'var(--warning-color, #f59e0b)',
            marginBottom: '8px'
          }}>
            Save your edit token now!
          </p>
          <input
            type="text"
            aria-label="Edit token"
            value={pendingHostedInfo.editToken}
            readOnly
            onClick={(e) => (e.target as HTMLInputElement).select()}
            style={{
              width: '100%',
              padding: '8px 12px',
              borderRadius: '4px',
              border: '1px solid var(--warning-color, #f59e0b)',
              backgroundColor: 'var(--bg-secondary)',
              color: 'var(--text-primary)',
              fontSize: '12px',
              fontFamily: 'monospace',
              marginBottom: '12px'
            }}
          />
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              className="btn btn-secondary"
              onClick={() => copyToClipboard(pendingHostedInfo.editToken)}
            >
              Copy Token
            </button>
            <button
              className="btn btn-secondary"
              onClick={() => {
                downloadHostedFeedBackup(
                  pendingHostedInfo.feedId,
                  pendingHostedInfo.editToken,
                  publisherFeed.title || 'Publisher Feed'
                );
              }}
            >
              Download Backup
            </button>
          </div>
        </div>
      )}

      {/* Error Display. The steps above show the progress to the eye; here it is spoken. */}
      <LiveStatus>
        {isPublishing && <span className="spoken-only">{progress?.message || 'Publishing...'}</span>}
        {!isPublishing && publishResult?.success && (
          <span className="spoken-only">
            The publisher feed is published.
            {publishResult.piStatus === 'failed' && ' Podcast Index could not be notified.'}
            {!!publishResult.catalogUpdateResults?.length && ` Publisher references: ${getCatalogUpdateSummary()}.`}
          </span>
        )}
        {publishResult && !publishResult.success && (
          <div style={{
            marginBottom: '16px',
            padding: '12px',
            backgroundColor: 'rgba(239, 68, 68, 0.1)',
            borderRadius: '8px',
            border: '1px solid var(--danger-color)'
          }}>
            {/* Not red: on the red ground that has only 4.3:1 in the dark theme. */}
            <p style={{ fontSize: '14px', color: 'var(--text-primary)' }}>
              ⚠ {publishResult.error || 'An error occurred during publishing'}
            </p>
          </div>
        )}
      </LiveStatus>

      {/* Publish Button */}
      <button
        className="btn btn-primary"
        onClick={handlePublish}
        disabled={isPublishing || !canPublish || showTokenSaveUI}
        style={{
          width: '100%',
          padding: '12px',
          fontSize: '16px',
          marginBottom: '16px'
        }}
      >
        {isPublishing
          ? (progress?.message || 'Publishing...')
          : isPublished
            ? 'Update Feed'
            : 'Publish to MSP'}
      </button>

      {/* Results */}
      {(feedUrl || publishResult?.feedUrl) && (
        <div style={{
          padding: '12px',
          backgroundColor: 'var(--bg-tertiary)',
          borderRadius: '8px',
          border: '1px solid var(--success-color)'
        }}>
          {/* Feed URL */}
          <div style={{ marginBottom: '12px' }}>
            <label htmlFor="publish-feedUrl" style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              marginBottom: '4px',
              fontSize: '13px',
              fontWeight: 600,
              color: 'var(--success-color)'
            }}>
              Publisher Feed URL
              {isNostrLinked && (
                <span style={{
                  fontSize: '11px',
                  padding: '2px 6px',
                  backgroundColor: 'rgba(139, 92, 246, 0.2)',
                  color: 'var(--accent-secondary)',
                  borderRadius: '4px'
                }}>
                  Linked to Nostr
                </span>
              )}
            </label>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <input
                id="publish-feedUrl"
                type="text"
                value={feedUrl || publishResult?.feedUrl || ''}
                readOnly
                onClick={(e) => (e.target as HTMLInputElement).select()}
                style={{
                  flex: 1,
                  padding: '8px 12px',
                  borderRadius: '4px',
                  border: '1px solid var(--success-color)',
                  backgroundColor: 'var(--bg-secondary)',
                  color: 'var(--text-primary)',
                  fontSize: '12px',
                  fontFamily: 'monospace'
                }}
              />
              <button
                className="btn btn-secondary"
                onClick={() => copyToClipboard(feedUrl || publishResult?.feedUrl || '')}
                style={{ padding: '8px 12px' }}
              >
                Copy
              </button>
            </div>
          </div>

          {/* Podcast Index Link */}
          {(publishResult?.piPageUrl || publishResult?.piStatus === 'pending' || publishResult?.piStatus === 'failed') && (
            <div style={{ paddingTop: '12px', borderTop: '1px solid var(--border-color)' }}>
              <div style={{
                display: 'block',
                marginBottom: '4px',
                fontSize: '13px',
                color: 'var(--text-secondary)'
              }}>
                Podcast Index
              </div>
              {publishResult.piPageUrl ? (
                <a
                  href={publishResult.piPageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ fontSize: '14px', color: 'var(--link-color)', wordBreak: 'break-all' }}
                >
                  {publishResult.piPageUrl}
                </a>
              ) : publishResult.piStatus === 'failed' ? (
                <p style={{ fontSize: '13px', color: 'var(--danger-color)', margin: 0 }}>
                  ⚠ Failed to notify Podcast Index. Feed was hosted successfully — you can retry via Save → Submit to PodcastIndex.
                </p>
              ) : (
                <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0 }}>
                  Feed submitted to Podcast Index. It may take a few minutes to appear.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Catalog Update Results */}
      {publishResult?.catalogUpdateResults && publishResult.catalogUpdateResults.length > 0 && (
        <div style={{
          marginTop: '16px',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          overflow: 'hidden'
        }}>
          <div style={{
            padding: '12px',
            backgroundColor: 'var(--bg-secondary)',
            borderBottom: '1px solid var(--border-color)',
            fontWeight: 500
          }}>
            Publisher Reference Updates
          </div>
          <div style={{ maxHeight: '200px', overflowY: 'auto' }}>
            {publishResult.catalogUpdateResults.map((result, idx) => (
              <div
                key={idx}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  padding: '10px 12px',
                  gap: '8px',
                  borderBottom: idx < publishResult.catalogUpdateResults!.length - 1 ? '1px solid var(--border-color)' : 'none'
                }}
              >
                <span style={{
                  width: '20px',
                  height: '20px',
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '12px',
                  backgroundColor: catalogResultTone(result.status) === 'ok' ? 'var(--button-success-bg)' :
                    catalogResultTone(result.status) === 'neutral' ? 'var(--text-secondary)' :
                      'var(--button-danger-bg)',
                  color: catalogResultTone(result.status) === 'neutral' ? 'var(--bg-primary)' : 'white'
                }}>
                  {result.status === 'updated' ? '✓' :
                    result.status === 'downloaded' ? '↓' :
                      result.status === 'skipped' ? '–' : '!'}
                </span>
                <span style={{ flex: 1, fontWeight: 500, fontSize: '14px' }}>{result.title}</span>
                <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                  {result.message}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Section>
  );
}
