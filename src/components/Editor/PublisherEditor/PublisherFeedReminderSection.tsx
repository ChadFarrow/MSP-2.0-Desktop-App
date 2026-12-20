import { useState, useEffect, useRef } from 'react';
import type { PublisherFeed } from '../../../types/feed';
import { getFeedUrlError, normalizeFeedUrl } from '../../../utils/urlValidation';
import { verifyFeedUrl, isGuardRefusal, FORCED_SUBMIT_NOTE } from '../../../utils/verifyFeedUrl';
import { Section } from '../../Section';
import { generatePublisherRssFeed, downloadXml } from '../../../utils/xmlGenerator';
import { safeFileName, toFileNamePart } from '../../../utils/downloadName';
import {
  createHostedFeed,
  createHostedFeedWithNostr,
  buildHostedUrl,
  generateEditToken,
  saveHostedFeedInfo,
  getHostedFeedInfo
} from '../../../utils/hostedFeed';
import { hasSigner, checkSignerConnection } from '../../../utils/nostrSigner';
import { useNostr } from '../../../store/nostrStore';
import { apiFetch } from '../../../utils/api';

interface PublisherFeedReminderSectionProps {
  publisherFeed: PublisherFeed;
  /** Store-level counter, bumped whenever a different publisher feed is loaded. */
  feedInstance: number;
}

export function PublisherFeedReminderSection({ publisherFeed, feedInstance }: PublisherFeedReminderSectionProps) {
  const { state: nostrState } = useNostr();
  const [isHosting, setIsHosting] = useState(false);
  const [result, setResult] = useState<{ success: boolean; message: string; url?: string } | null>(null);
  const [selfHostedUrl, setSelfHostedUrl] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [piResult, setPiResult] = useState<{ success: boolean; message: string } | null>(null);
  // Latch: set when the reachability check warns, so a second click submits anyway.
  const [bypassVerify, setBypassVerify] = useState(false);
  const loadedInstance = useRef(feedInstance);

  // Same reason as DownloadCatalogSection: this section survives an import, so the
  // URL and result banners from the previous feed have to be dropped or they read
  // as belonging to the feed that was just loaded.
  useEffect(() => {
    if (loadedInstance.current === feedInstance) return;
    loadedInstance.current = feedInstance;
    setSelfHostedUrl('');
    setResult(null);
    setPiResult(null);
    setBypassVerify(false);
  }, [feedInstance]);

  const podcastGuid = publisherFeed.podcastGuid;
  const existingInfo = podcastGuid ? getHostedFeedInfo(podcastGuid) : null;
  const isAlreadyHosted = !!existingInfo;
  const selfHostedUrlError = getFeedUrlError(selfHostedUrl);

  const handleHostOnMSP = async () => {
    if (!podcastGuid) {
      setResult({ success: false, message: 'Please set a Publisher GUID first' });
      return;
    }

    setIsHosting(true);
    setResult(null);

    try {
      const xml = generatePublisherRssFeed({ ...publisherFeed, lastBuildDate: new Date().toUTCString() });
      const title = publisherFeed.title || 'Publisher Feed';
      const editToken = generateEditToken();
      const shouldLinkNostr = nostrState.isLoggedIn && nostrState.user?.pubkey && hasSigner();

      if (shouldLinkNostr) {
        const health = await checkSignerConnection();
        if (!health.connected) {
          setResult({ success: false, message: health.error ?? 'Nostr signer is not connected.' });
          setIsHosting(false);
          return;
        }
      }

      let response;
      if (shouldLinkNostr) {
        response = await createHostedFeedWithNostr(xml, title, podcastGuid, editToken);
        saveHostedFeedInfo(podcastGuid, {
          feedId: response.feedId,
          editToken,
          createdAt: Date.now(),
          lastUpdated: Date.now(),
          ownerPubkey: nostrState.user?.pubkey,
          linkedAt: Date.now()
        });
      } else {
        response = await createHostedFeed(xml, title, podcastGuid, editToken);
        saveHostedFeedInfo(podcastGuid, {
          feedId: response.feedId,
          editToken,
          createdAt: Date.now(),
          lastUpdated: Date.now()
        });
      }

      const feedUrl = response.url;

      // Auto-submit to Podcast Index. feedUrl came back from createHostedFeed, so
      // it's MSP-hosted and the reachability guard skips it — no refusal to handle.
      try {
        const piParams = new URLSearchParams({ url: feedUrl });
        if (publisherFeed.medium) piParams.set('medium', publisherFeed.medium);
        if (publisherFeed.podcastGuid) piParams.set('guid', publisherFeed.podcastGuid);
        await apiFetch(`/api/pubnotify?${piParams}`);
      } catch {
        // Silent fail for PI submission - feed is still hosted
      }

      setResult({
        success: true,
        message: 'Publisher feed hosted and submitted to Podcast Index!',
        url: feedUrl
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Failed to host feed';
      if (errMsg.includes('already exists')) {
        const url = buildHostedUrl(podcastGuid);
        setResult({
          success: true,
          message: 'Feed already hosted on MSP',
          url
        });
      } else {
        setResult({ success: false, message: errMsg });
      }
    } finally {
      setIsHosting(false);
    }
  };

  const handleDownload = () => {
    const xml = generatePublisherRssFeed({ ...publisherFeed, lastBuildDate: new Date().toUTCString() });
    const safeTitle = toFileNamePart(publisherFeed.title, { fallback: 'publisher-feed' });
    downloadXml(xml, safeFileName(publisherFeed.sourceFileName) ?? `${safeTitle}.xml`);
  };

  const handleSubmitToPodcastIndex = async () => {
    const feedUrl = normalizeFeedUrl(selfHostedUrl);
    if (!feedUrl) return;

    setIsSubmitting(true);
    setPiResult(null);

    try {
      // Confirm the self-hosted URL resolves before registering it in PI.
      // The latch doubles as the override: set by this check or by a server
      // refusal, and cleared whenever the URL changes.
      const force = bypassVerify;
      if (!force) {
        const check = await verifyFeedUrl(feedUrl);
        if (!check.ok) {
          setPiResult({ success: false, message: `${check.warning} Click again to submit anyway.` });
          setBypassVerify(true);
          return;
        }
      }

      const params = new URLSearchParams({ url: feedUrl });
      if (publisherFeed.medium) params.set('medium', publisherFeed.medium);
      if (force) params.set('force', '1');
      const response = await fetch(`/api/pubnotify?${params}`);
      const data = await response.json();

      if (!response.ok) {
        if (isGuardRefusal(data)) {
          setPiResult({ success: false, message: `${data.error} Click again to submit anyway.` });
          setBypassVerify(true);
          return;
        }
        throw new Error(data.error || 'Failed to submit to Podcast Index');
      }

      setPiResult({
        success: true,
        message: `Feed submitted to Podcast Index! It may take a moment to appear.${force ? FORCED_SUBMIT_NOTE : ''}`
      });
    } catch (err) {
      setPiResult({ success: false, message: err instanceof Error ? err.message : 'Failed to submit' });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Section title="Before adding the publisher feed to the catalog feeds" icon="&#9888;">
      <div style={{
        backgroundColor: 'rgba(139, 92, 246, 0.1)',
        border: '1px solid rgba(139, 92, 246, 0.3)',
        borderRadius: '8px',
        padding: '16px'
      }}>
        <p style={{ margin: 0, marginBottom: '16px', fontWeight: 500 }}>
          Your publisher feed must be hosted and submitted to the Podcast Index before continuing.
        </p>

        <div style={{ display: 'flex', gap: '16px' }}>
          <div style={{ flex: 1 }}>
            <p style={{ margin: 0, marginBottom: '8px', fontSize: '13px', color: 'var(--text-secondary)' }}>
              Host it yourself
            </p>
            <button
              className="btn btn-secondary"
              onClick={handleDownload}
              style={{ width: '100%' }}
            >
              Download Feed
            </button>
          </div>
          <div style={{ flex: 1 }}>
            <p style={{ margin: 0, marginBottom: '8px', fontSize: '13px', color: 'var(--text-secondary)' }}>
              Or let MSP handle it
            </p>
            <button
              className="btn btn-secondary"
              onClick={handleHostOnMSP}
              disabled={isHosting || !podcastGuid || isAlreadyHosted}
              style={{ width: '100%' }}
            >
              {isHosting ? 'Hosting...' : isAlreadyHosted ? 'Already Hosted' : 'Host on MSP'}
            </button>
          </div>
        </div>

        {/* Submit self-hosted feed to Podcast Index */}
        <div style={{ marginTop: '16px', paddingTop: '16px', borderTop: '1px solid rgba(139, 92, 246, 0.2)' }}>
          <p style={{ margin: 0, marginBottom: '8px', fontSize: '13px', color: 'var(--text-secondary)' }}>
            Already hosting your feed? Submit the URL to Podcast Index.
          </p>
          <div style={{ display: 'flex', gap: '8px' }}>
            <input
              type="text"
              value={selfHostedUrl}
              onChange={(e) => {
                setSelfHostedUrl(normalizeFeedUrl(e.target.value));
                setBypassVerify(false);
                setPiResult(null);
              }}
              placeholder="https://example.com/publisher-feed.xml"
              style={{
                flex: 1,
                padding: '8px 12px',
                borderRadius: '4px',
                border: `1px solid ${selfHostedUrlError ? 'var(--error, #ef4444)' : 'var(--border-color)'}`,
                backgroundColor: 'var(--bg-secondary)',
                color: 'var(--text-primary)',
                fontSize: '13px',
                fontFamily: 'monospace'
              }}
            />
            <button
              className="btn btn-secondary"
              onClick={handleSubmitToPodcastIndex}
              disabled={isSubmitting || !selfHostedUrl || !!selfHostedUrlError}
            >
              {isSubmitting ? 'Submitting...' : bypassVerify ? 'Submit anyway' : 'Submit to PI'}
            </button>
          </div>
          {selfHostedUrlError && (
            <p style={{ color: 'var(--error, #ef4444)', fontSize: '13px', marginTop: '6px', marginBottom: 0 }}>
              {selfHostedUrlError}
            </p>
          )}
          {piResult && (
            <p style={{
              color: piResult.success ? 'var(--success-color, #22c55e)' : 'var(--danger-color, #ef4444)',
              fontSize: '13px',
              marginTop: '8px',
              margin: '8px 0 0 0'
            }}>
              {piResult.success ? '✓ ' : ''}{piResult.message}
            </p>
          )}
        </div>

        {isAlreadyHosted && existingInfo && (
          <p style={{ color: 'var(--success-color, #22c55e)', fontSize: '13px', marginTop: '8px' }}>
            ✓ Hosted at:{' '}
            <a
              href={buildHostedUrl(existingInfo.feedId)}
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: '#ff9900' }}
            >
              {buildHostedUrl(existingInfo.feedId)}
            </a>
          </p>
        )}

        {result && (
          <p style={{
            color: result.success ? 'var(--success-color, #22c55e)' : 'var(--danger-color, #ef4444)',
            fontSize: '13px',
            marginTop: '8px'
          }}>
            {result.success ? '✓ ' : ''}{result.message}
            {result.url && (
              <>
                {' '}
                <a
                  href={result.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: '#ff9900' }}
                >
                  View Feed
                </a>
              </>
            )}
          </p>
        )}

        {!podcastGuid && (
          <p style={{ color: 'var(--danger-color, #ef4444)', fontSize: '13px', marginTop: '8px' }}>
            Please set a Publisher GUID in the Publisher Info section first.
          </p>
        )}
      </div>
    </Section>
  );
}
