import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getAuthHeaders } from './_utils/podcastIndex.js';
import { schedulePodping } from './_utils/feedUtils.js';
import { getFeedUrlError, normalizeFeedUrl } from './_utils/urlValidation.js';
import { guardFeedSubmission, wantsForce } from './_utils/feedReachability.js';
import { getClientIp } from './_utils/urlSafety.js';
import { applyCors } from './_utils/cors.js';
import { checkRateLimit } from './_utils/rateLimiter.js';
import { USER_AGENT } from './_utils/userAgent.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Public: the WordPress plugin calls this from each artist's own site, so the
  // origins can't be listed. Safe because auth is headers, never cookies.
  if (applyCors(req, res, { methods: 'GET, OPTIONS', public: true })) {
    return;
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { url: rawUrl, guid, medium, force } = req.query;

  if (!rawUrl || typeof rawUrl !== 'string') {
    return res.status(400).json({ error: 'Missing url parameter' });
  }

  // Strip whitespace a copy/paste dragged along before anything looks at the URL.
  // new URL() tolerates edge spaces, so without this the format check below passes
  // and getFeedUrlError then rejects a URL the user sees as perfectly clean.
  const url = normalizeFeedUrl(rawUrl);
  if (!url) {
    return res.status(400).json({ error: 'Missing url parameter' });
  }

  // GUID is optional but preferred for lookup
  const podcastGuid = typeof guid === 'string' ? guid : undefined;
  // Medium is optional; passed through to podping so indexers classify the feed correctly
  const podpingMedium = typeof medium === 'string' ? medium : undefined;

  try {
    // Validate URL format
    new URL(url);
  } catch {
    return res.status(400).json({ error: 'Invalid URL format' });
  }

  // Reject URLs with characters that cause Podcast Index indexing issues or duplicates
  const urlError = getFeedUrlError(url);
  if (urlError) {
    return res.status(400).json({ error: urlError });
  }

  // Rate-limited since the WordPress plugin made this endpoint callable from
  // any origin: it spends MSP's Podcast Index credentials. Per warm lambda, like
  // every limit here — see _utils/rateLimiter.ts.
  const rate = checkRateLimit(`pubnotify:${getClientIp(req)}`, { limit: 60, windowMs: 3600_000 });
  if (!rate.allowed) {
    res.setHeader('Retry-After', Math.ceil(rate.retryAfterMs / 1000));
    return res.status(429).json({ error: 'Too many Podcast Index notifications. Try again later.' });
  }

  // Don't register a feed crawlers can't fetch. Podcast Index keeps the entry
  // forever as a permanently blank record while we tell the user it worked.
  // Refuses only on a confirmed block or a missing file (404/410), and fails open
  // otherwise; `force=1` is the
  // user's explicit "Submit anyway".
  const refusal = await guardFeedSubmission(url, { force: wantsForce(force), clientIp: getClientIp(req) });
  if (refusal) {
    return res.status(400).json(refusal);
  }

  try {
    // First, notify Podcast Index about the feed (no auth required)
    const pubnotifyUrl = `https://api.podcastindex.org/api/1.0/hub/pubnotify?url=${encodeURIComponent(url)}`;
    const notifyResponse = await fetch(pubnotifyUrl, {
      headers: {
        'User-Agent': USER_AGENT
      }
    });

    // Handle potentially empty response body
    const notifyText = await notifyResponse.text();
    let notifyData: Record<string, unknown> = {};
    if (notifyText) {
      try {
        notifyData = JSON.parse(notifyText);
      } catch {
        // Response is not JSON, treat as success if status is ok
      }
    }

    if (!notifyResponse.ok) {
      return res.status(notifyResponse.status).json({
        error: typeof notifyData.description === 'string' && notifyData.description
          ? notifyData.description
          : 'Failed to notify Podcast Index',
        details: notifyData
      });
    }

    // Broadcast a podping so indexers that watch Hive re-crawl too. Fire-and-forget;
    // Railway/hivepinger handles its own retries. publisherPublish.ts calls this right
    // after writing an MSP-hosted album, so a hosted URL waits for the caches to catch up.
    schedulePodping(url, { medium: podpingMedium });

    // Then, look up the feed to get its Podcast Index ID (requires auth)
    // Try GUID lookup first (more reliable), fall back to URL lookup
    let podcastIndexId: number | null = null;
    let podcastIndexPageUrl: string | null = null;
    // Diagnostic detail for when add/byfeedurl fails to register the feed.
    let addResult: Record<string, unknown> | null = null;

    const authHeaders = getAuthHeaders();
    if (authHeaders) {
      // Try lookup by GUID first if available
      if (podcastGuid) {
        try {
          const lookupUrl = `https://api.podcastindex.org/api/1.0/podcasts/byguid?guid=${encodeURIComponent(podcastGuid)}`;
          const lookupResponse = await fetch(lookupUrl, { headers: authHeaders });
          const lookupData = await lookupResponse.json();

          if (lookupResponse.ok && lookupData.feed?.id) {
            podcastIndexId = lookupData.feed.id;
            podcastIndexPageUrl = `https://podcastindex.org/podcast/${podcastIndexId}`;
          }
        } catch (lookupErr) {
          console.warn('Failed to lookup feed by GUID:', lookupErr);
        }
      }

      // Fall back to URL lookup if GUID lookup didn't find a result
      if (!podcastIndexId) {
        try {
          const lookupUrl = `https://api.podcastindex.org/api/1.0/podcasts/byfeedurl?url=${encodeURIComponent(url)}`;
          const lookupResponse = await fetch(lookupUrl, { headers: authHeaders });
          const lookupData = await lookupResponse.json();

          if (lookupResponse.ok && lookupData.feed?.id) {
            podcastIndexId = lookupData.feed.id;
            podcastIndexPageUrl = `https://podcastindex.org/podcast/${podcastIndexId}`;
          }
        } catch (lookupErr) {
          // Lookup failed but pubnotify succeeded, continue without ID
          console.warn('Failed to lookup feed by URL:', lookupErr);
        }
      }

      // Always call add/byfeedurl to register the URL with Podcast Index.
      // Even if the feed exists by GUID, the URL may be new (e.g. nsite URL).
      try {
        const addResponse = await fetch(
          `https://api.podcastindex.org/api/1.0/add/byfeedurl?url=${encodeURIComponent(url)}`,
          { method: 'POST', headers: authHeaders }
        );
        const addText = await addResponse.text();
        if (addText) {
          try {
            const addData = JSON.parse(addText);
            if (addData.feed?.id) {
              podcastIndexId = addData.feed.id;
              podcastIndexPageUrl = `https://podcastindex.org/podcast/${podcastIndexId}`;
            } else {
              // PI accepted the request but didn't register the feed — capture why.
              addResult = { httpStatus: addResponse.status, status: addData.status, description: addData.description ?? null };
              console.warn(`PI add/byfeedurl did not register ${url} — HTTP ${addResponse.status}, status=${addData.status}, description=${addData.description ?? '(none)'}`);
            }
          } catch {
            addResult = { httpStatus: addResponse.status, description: `non-JSON: ${addText.slice(0, 200)}` };
            console.warn(`PI add/byfeedurl returned non-JSON for ${url} — HTTP ${addResponse.status}`);
          }
        } else {
          addResult = { httpStatus: addResponse.status, description: 'empty response body' };
          console.warn(`PI add/byfeedurl returned empty body for ${url} — HTTP ${addResponse.status}`);
        }
      } catch (addErr) {
        addResult = { error: addErr instanceof Error ? addErr.message : String(addErr) };
        console.warn('Failed to add feed to Podcast Index:', addErr);
      }
    }

    return res.status(200).json({
      success: true,
      message: 'Feed submitted to Podcast Index',
      podcastIndexId,
      podcastIndexUrl: podcastIndexPageUrl,
      // Present only when the add did NOT return a feed id — explains the failure.
      ...(podcastIndexId ? {} : { addResult }),
      details: notifyData
    });
  } catch (error) {
    return res.status(500).json({
      error: 'Failed to contact Podcast Index',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
}
