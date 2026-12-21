import type { VercelRequest, VercelResponse } from '@vercel/node';
import { put, del, list } from '@vercel/blob';
import { randomBytes } from 'crypto';
import { parseAuthHeader, parseFeedAuthHeader } from '../_utils/adminAuth.js';
import {
  notifyPodcastIndex,
  lookupPodcastIndexId,
  getBaseUrl,
  hashToken,
  isValidFeedId,
  timingSafeEqualString
} from '../_utils/feedUtils.js';
import { extractPodcastMedium, isWellFormedRss } from '../_utils/xmlUtils.js';
import { applyCors } from '../_utils/cors.js';
import { parseEmailAuthHeader } from '../_utils/emailAuth.js';
import { addFeedToAccount } from '../_utils/accountStore.js';
import { listAll, type BlobFile } from '../_utils/blobList.js';

/**
 * How long after the backup of a delete the GUID stays taken: the CDN's 60 s, and the 130 s
 * that the delete itself can run at most (maxDuration in vercel.json).
 */
const DELETED_FEED_WAIT_MS = 190_000;

// Generate a secure edit token
function generateEditToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * The meta files of the feeds that one Nostr key owns. A file that can't be read names
 * no owner here.
 */
async function ownedBy(pubkey: string, metaFiles: BlobFile[]): Promise<BlobFile[]> {
  const owners = await Promise.all(metaFiles.map(async (file): Promise<string | undefined> => {
    try {
      return (await (await fetch(file.url)).json()).ownerPubkey;
    } catch {
      return undefined;
    }
  }));
  return metaFiles.filter((_, i) => owners[i] === pubkey);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Public: the WordPress plugin calls this from each artist's own site, so the
  // origins can't be listed. Safe because auth is headers, never cookies.
  if (applyCors(req, res, {
    methods: 'GET, POST, OPTIONS',
    headers: 'Content-Type, X-Edit-Token, Authorization, X-Admin-Key, X-Email-Session',
    public: true
  })) {
    return;
  }

  // GET - List feeds (admin sees all, regular users see their own)
  if (req.method === 'GET') {
    // Check legacy admin key
    const adminKey = req.headers['x-admin-key'];
    // Constant-time: this is a static, long-lived, full-privilege bearer secret,
    // and === short-circuits on the first differing byte. Same treatment the edit
    // tokens already get a few lines away.
    const hasLegacyAdmin = !!process.env.MSP_ADMIN_KEY && typeof adminKey === 'string' &&
      timingSafeEqualString(adminKey, process.env.MSP_ADMIN_KEY);

    // Check Nostr auth header - first try admin, then regular user
    const authHeader = req.headers['authorization'] as string | undefined;
    const nostrAdminAuth = await parseAuthHeader(authHeader);
    const nostrUserAuth = !nostrAdminAuth.valid ? await parseFeedAuthHeader(authHeader) : nostrAdminAuth;

    const isAdmin = hasLegacyAdmin || nostrAdminAuth.valid;
    const userPubkey = nostrUserAuth.valid ? nostrUserAuth.pubkey : undefined;

    if (!isAdmin && !userPubkey) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    try {
      // Every page: a feed has up to 12 files here (XML, meta, 10 backups), so one page
      // of 1,000 ends before the hundredth busy feed.
      const blobs = await listAll('feeds/');
      const allMetaBlobs = blobs.filter(b => b.pathname.endsWith('.meta.json'));
      // The small meta file says whose a feed is, so nobody else's XML is read and nobody
      // else's Podcast Index id looked up.
      const metaBlobs = isAdmin || !userPubkey ? allMetaBlobs : await ownedBy(userPubkey, allMetaBlobs);
      const xmlBlobs = blobs.filter(b => b.pathname.endsWith('.xml') && !b.pathname.includes('.backup.'));

      let feeds = await Promise.all(
        metaBlobs.map(async (blob) => {
          const response = await fetch(blob.url);
          const text = await response.text();
          const meta = text ? JSON.parse(text) : {};
          const feedId = blob.pathname.replace('feeds/', '').replace('.meta.json', '');

          // Try to extract author and medium from the XML feed
          let author: string | undefined;
          let medium: string | undefined;
          const xmlBlob = xmlBlobs.find(b => b.pathname === `feeds/${feedId}.xml`);
          if (xmlBlob) {
            try {
              const xmlResponse = await fetch(xmlBlob.url);
              const xml = await xmlResponse.text();
              // Extract itunes:author using regex
              const authorMatch = xml.match(/<itunes:author>([^<]+)<\/itunes:author>/);
              if (authorMatch) {
                author = authorMatch[1];
              }
              const extractedMedium = extractPodcastMedium(xml);
              if (extractedMedium) {
                medium = extractedMedium;
              }
            } catch {
              // Ignore errors extracting metadata
            }
          }

          // Look up PI ID if missing and update metadata in background
          let podcastIndexId = meta.podcastIndexId;
          if (!podcastIndexId) {
            // feedId is the podcast GUID, use it to lookup on PI
            podcastIndexId = await lookupPodcastIndexId(feedId);
            if (podcastIndexId) {
              // Update metadata with PI ID (don't await - fire and forget)
              put(`feeds/${feedId}.meta.json`, JSON.stringify({
                ...meta,
                podcastIndexId
              }), {
                access: 'public',
                contentType: 'application/json',
                addRandomSuffix: false
              }).catch(err => console.warn('Failed to update metadata with PI ID:', err));
            }
          }

          return { feedId, author, medium, ...meta, podcastIndexId };
        })
      );

      // If not admin, filter to only show user's own feeds
      if (!isAdmin && userPubkey) {
        feeds = feeds.filter((feed: { ownerPubkey?: string }) => feed.ownerPubkey === userPubkey);
      }

      return res.status(200).json({ feeds, count: feeds.length });
    } catch (error) {
      console.error('Error listing feeds:', error);
      return res.status(500).json({ error: 'Failed to list feeds' });
    }
  }

  // POST - Create new feed
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { xml, title, podcastGuid, editToken: clientToken, isDraft } = req.body;

    // Validate input
    if (!xml || typeof xml !== 'string') {
      return res.status(400).json({ error: 'Missing XML content' });
    }

    if (!podcastGuid || typeof podcastGuid !== 'string') {
      return res.status(400).json({ error: 'Missing podcast GUID' });
    }

    // Validate UUID format
    if (!isValidFeedId(podcastGuid)) {
      return res.status(400).json({ error: 'Invalid podcast GUID format' });
    }

    // Size limit: 1MB (before validation — validation walks the whole document)
    if (xml.length > 1024 * 1024) {
      return res.status(400).json({ error: 'XML content too large (max 1MB)' });
    }

    if (!isWellFormedRss(xml)) {
      return res.status(400).json({ error: 'Invalid XML format' });
    }

    // Use podcast GUID as feed ID (one feed per podcast)
    const feedId = podcastGuid;

    // Refuse if EITHER blob already exists.
    //
    // This used to check only the metadata file, then write the XML below with
    // allowOverwrite: true. So a feed whose .xml existed without a .meta.json could
    // be claimed by an anonymous POST — the live feed content was overwritten and a
    // fresh meta blob was written carrying the caller's editTokenHash. feedId is the
    // podcastGuid, which is published in every feed's <podcast:guid>, so the attacker
    // did not need to guess anything.
    //
    // Checking the .xml too also closes the smaller version of the same hole: an
    // orphaned .xml from a half-finished create or delete is no longer silently
    // adopted by whoever POSTs next.
    const { blobs } = await list({ prefix: `feeds/${feedId}.` });
    const metaPath = `feeds/${feedId}.meta.json`;
    const xmlPath = `feeds/${feedId}.xml`;
    const existing = blobs.find(b => b.pathname === metaPath || b.pathname === xmlPath);
    if (existing) {
      return res.status(409).json({
        error: 'Feed already exists for this podcast. Use your edit token to update it, or use the Restore flow.',
        feedId
      });
    }

    // Files are read through a CDN that can serve a deleted one for another minute, the
    // ownership record too. So the GUID of a deleted feed is free again only when no request
    // can read the earlier record. A delete saves a backup first: the newest one has the time.
    const backupTimes = blobs
      .filter(b => b.pathname.startsWith(`feeds/${feedId}.backup.`))
      .map(b => new Date(b.uploadedAt).getTime());
    const waitMs = Math.max(...backupTimes) + DELETED_FEED_WAIT_MS - Date.now();
    if (waitMs > 0) {
      res.setHeader('Retry-After', Math.ceil(waitMs / 1000).toString());
      return res.status(503).json({ error: 'A feed with this GUID was deleted a moment ago. Wait a few minutes, then save again.' });
    }

    // Use client-provided token or generate one
    const editToken = (typeof clientToken === 'string' && clientToken.length >= 32)
      ? clientToken
      : generateEditToken();
    const editTokenHash = hashToken(editToken);

    // An identity that is sent has to be good. Creating the feed without the owner that
    // the caller named would leave its edit token as the only way in, and the caller
    // would believe the feed is on their account.
    //
    // Check for Nostr auth - if provided, set owner immediately
    const authHeader = req.headers['authorization'] as string | undefined;
    let ownerPubkey: string | undefined;
    let linkedAt: string | undefined;

    if (authHeader?.startsWith('Nostr ')) {
      const nostrAuth = await parseFeedAuthHeader(authHeader);
      if (!nostrAuth.valid || !nostrAuth.pubkey) {
        return res.status(401).json({ error: `Your Nostr sign-in was not accepted (${nostrAuth.error || 'invalid event'}). The feed was not saved.` });
      }
      ownerPubkey = nostrAuth.pubkey;
      linkedAt = Date.now().toString();
    }

    // Check for an email session - if provided, set the email owner immediately
    const emailSessionHeader = req.headers['x-email-session'] as string | undefined;
    let ownerEmailHash: string | undefined;
    let emailLinkedAt: string | undefined;

    if (emailSessionHeader) {
      const emailAuth = parseEmailAuthHeader(emailSessionHeader);
      if (!emailAuth.valid || !emailAuth.emailHash) {
        return res.status(401).json({ error: 'Your email sign-in has ended. Sign in again, then save.' });
      }
      ownerEmailHash = emailAuth.emailHash;
      emailLinkedAt = Date.now().toString();
    }

    // Store feed XML in Vercel Blob.
    //
    // allowOverwrite is false on purpose. It used to be true, to "handle orphaned
    // blobs from incomplete deletions" — but silently adopting an orphaned .xml is
    // exactly the takeover above, and the existence check now refuses that case
    // explicitly. Keeping it false also turns the remaining race (a blob appearing
    // between the check and this write) into a hard error rather than a silent
    // overwrite of somebody else's feed.
    const blob = await put(xmlPath, xml, {
      access: 'public',
      contentType: 'application/rss+xml',
      addRandomSuffix: false,
      allowOverwrite: false
    });

    // Store metadata separately (Vercel Blob doesn't support custom metadata), before
    // anything slow: a feed without this record cannot be updated or created again.
    // Never write it again after the notice below: this copy would replace what happened
    // meanwhile (a linked account, a delete, another person's new feed). The Podcast Index
    // id goes to the caller only, and the feed list looks it up.
    try {
      await put(metaPath, JSON.stringify({
        editTokenHash,
        createdAt: Date.now().toString(),
        title: (typeof title === 'string' ? title : 'Untitled Feed').slice(0, 200),
        ownerPubkey,
        linkedAt,
        ownerEmailHash,
        emailLinkedAt,
        ...(isDraft === true && { isDraft: true })
      }), {
        access: 'public',
        contentType: 'application/json',
        addRandomSuffix: false,
        allowOverwrite: true
      });
    } catch (error) {
      // Take back what this request wrote, or the next try gets the 409 above. The record
      // too: the store can hold it although the answer was lost. Both are ours, because
      // the XML write above fails on a feed that exists.
      await del([blob.url, metaPath]).catch(() => { /* the first error says more */ });
      throw error;
    }

    // Build stable URL
    const stableUrl = `${getBaseUrl()}/api/hosted/${feedId}.xml`;

    // Extract podcast:medium from XML for podping broadcast (music/video/publisher)
    const medium = extractPodcastMedium(xml);

    // Only notify Podcast Index if not a draft
    const piResult = (isDraft === true) ? null : await notifyPodcastIndex(stableUrl, { medium });
    const podcastIndexId = piResult ? piResult.podcastIndexId : undefined;

    // Index the new feed to the email account so it appears in "My Feeds"
    if (ownerEmailHash) {
      await addFeedToAccount(ownerEmailHash, feedId).catch(() => { /* best-effort */ });
    }

    return res.status(201).json({
      feedId,
      editToken, // Only returned once at creation!
      url: stableUrl,
      blobUrl: blob.url,
      podcastIndexId,
      // Present only when PI declined to register the feed — lets the UI say why.
      ...(piResult?.addResult ? { addResult: piResult.addResult } : {}),
      isDraft: isDraft === true
    });
  } catch (error) {
    console.error('Error creating hosted feed:', error);
    return res.status(500).json({ error: 'Failed to create feed' });
  }
}
