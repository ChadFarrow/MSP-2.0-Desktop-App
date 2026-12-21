// Hosted feed API utilities
import { toFileNamePart } from './downloadName';
import { hostedFeedStorage, type HostedFeedInfo } from './storage';
import { createAdminAuthHeader } from './adminAuth';
import { extractErrorMessage } from './errorHandling';
import { hasSigner } from './nostrSigner';
import { apiFetch, isTauri, resolveApiUrl } from './api';
import { saveToDesktop, loadFromDesktop, DESKTOP_KEYS } from './desktopStorage';
import { isEmailLoggedIn, withEmailAuth } from './emailSession';

// Re-export type for backward compatibility
export type { HostedFeedInfo };

// Type for the desktop credentials map
type HostedCredentialsMap = Record<string, HostedFeedInfo>;

/**
 * Sync all hosted credentials to desktop filesystem
 */
async function syncCredentialsToDesktop(podcastGuid: string, info: HostedFeedInfo | null): Promise<void> {
  const existing = await loadFromDesktop<HostedCredentialsMap>(DESKTOP_KEYS.HOSTED_CREDENTIALS) || {};
  if (info) {
    existing[podcastGuid] = info;
  } else {
    delete existing[podcastGuid];
  }
  await saveToDesktop(DESKTOP_KEYS.HOSTED_CREDENTIALS, existing);
}

/**
 * Get stored hosted feed info from localStorage
 */
export function getHostedFeedInfo(podcastGuid: string): HostedFeedInfo | null {
  return hostedFeedStorage.load(podcastGuid);
}

/**
 * Save hosted feed info to localStorage and desktop filesystem
 */
export function saveHostedFeedInfo(podcastGuid: string, info: HostedFeedInfo): void {
  hostedFeedStorage.save(podcastGuid, info);
  // Also persist to desktop filesystem (fire-and-forget)
  syncCredentialsToDesktop(podcastGuid, info);
}

/**
 * Clear hosted feed info from localStorage and desktop filesystem
 */
export function clearHostedFeedInfo(podcastGuid: string): void {
  hostedFeedStorage.clear(podcastGuid);
  // Also clear from desktop filesystem (fire-and-forget)
  syncCredentialsToDesktop(podcastGuid, null);
}

/**
 * Hydrate hosted credentials from desktop filesystem into localStorage.
 * Called on startup when running in Tauri.
 */
export async function hydrateHostedCredentials(): Promise<number> {
  const credMap = await loadFromDesktop<HostedCredentialsMap>(DESKTOP_KEYS.HOSTED_CREDENTIALS);
  if (!credMap) return 0;

  let restored = 0;
  for (const [guid, info] of Object.entries(credMap)) {
    // Only restore if localStorage doesn't already have it
    if (!hostedFeedStorage.load(guid)) {
      hostedFeedStorage.save(guid, info);
      restored++;
    }
  }
  return restored;
}

/**
 * Why Podcast Index declined to register the feed. Mirror of `PodcastIndexAddResult`
 * in `api/_utils/feedUtils.ts` — the frontend can't import from `api/`, so the shape
 * is intentionally duplicated (same arrangement as `urlValidation.ts`). Keep in sync.
 */
export interface PodcastIndexAddResult {
  httpStatus?: number;
  status?: unknown;
  description?: string | null;
  error?: string;
}

/** Human-readable reason from an `addResult`, or null when it carries nothing useful. */
export function describeAddResult(result?: PodcastIndexAddResult | null): string | null {
  if (!result) return null;
  const detail = result.description || result.error;
  return detail ? String(detail) : null;
}

interface CreateFeedResponse {
  feedId: string;
  editToken: string;
  url: string;
  blobUrl: string;
  podcastIndexId?: number;
  /** Present only when `podcastIndexId` is absent — explains why. */
  addResult?: PodcastIndexAddResult;
  isDraft?: boolean;
}

/**
 * Generate a random edit token (32 bytes, base64url encoded)
 */
export function generateEditToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  // Convert to base64url
  const base64 = btoa(String.fromCharCode(...bytes));
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

/**
 * A refused hosted-feed request. `status` is the HTTP status, so callers can tell
 * "already exists" (409) from "not yours" (401/403) without matching message text.
 */
export class HostedFeedError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'HostedFeedError';
    this.status = status;
  }
}

/**
 * Create a new hosted feed
 */
export async function createHostedFeed(
  xml: string,
  title: string,
  podcastGuid: string,
  editToken?: string,
  isDraft?: boolean
): Promise<CreateFeedResponse> {
  const response = await apiFetch('/api/hosted', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ xml, title, podcastGuid, editToken, isDraft })
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to create feed' }));
    throw new HostedFeedError(error.error || 'Failed to create feed', response.status);
  }

  return response.json();
}

interface UpdateFeedResponse {
  success: boolean;
  podcastIndexId?: number;
  /** Present only when `podcastIndexId` is absent — explains why. */
  addResult?: PodcastIndexAddResult;
  isDraft?: boolean;
}

/**
 * Update an existing hosted feed
 */
export async function updateHostedFeed(
  feedId: string,
  editToken: string,
  xml: string,
  title: string,
  isDraft?: boolean
): Promise<UpdateFeedResponse> {
  const response = await apiFetch(`/api/hosted/${feedId}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Edit-Token': editToken
    },
    body: JSON.stringify({ xml, title, isDraft })
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to update feed' }));
    throw new HostedFeedError(error.error || 'Failed to update feed', response.status);
  }

  return response.json();
}

/**
 * Delete a hosted feed
 */
export async function deleteHostedFeed(
  feedId: string,
  editToken: string
): Promise<void> {
  const response = await apiFetch(`/api/hosted/${feedId}`, {
    method: 'DELETE',
    headers: { 'X-Edit-Token': editToken }
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to delete feed' }));
    throw new HostedFeedError(error.error || 'Failed to delete feed', response.status);
  }
}

/**
 * Build the stable URL for a hosted feed.
 * Always uses the canonical domain (VITE_CANONICAL_URL, else musicsideproject.com)
 * so feed URLs never bake in a preview/legacy host like msp.podtards.com.
 */
export function buildHostedUrl(feedId: string): string {
  const base = (import.meta.env.VITE_CANONICAL_URL || 'https://musicsideproject.com').replace(/\/$/, '');
  return `${base}/api/hosted/${feedId}.xml`;
}

/**
 * Backup file structure for hosted feeds
 */
export interface HostedFeedBackup {
  _info: string;
  album: string;
  feedUrl: string;
  feedId: string;
  podcastGuid: string;
  editToken: string;
  createdAt: string;
}

/**
 * Save a backup JSON file containing hosted feed credentials. False: there is no file.
 * The desktop app asks where to save it, and says so itself when the write fails, because
 * PublishSection.tsx (web's file) doesn't read the answer. A browser only starts a download.
 */
export async function downloadHostedFeedBackup(
  feedId: string,
  editToken: string,
  albumTitle: string,
  podcastGuid?: string
): Promise<boolean> {
  const backup: HostedFeedBackup = {
    _info: 'MSP Hosted Feed Backup - Keep this file safe!',
    album: albumTitle,
    feedUrl: buildHostedUrl(feedId),
    feedId: feedId,
    podcastGuid: podcastGuid || feedId,
    editToken: editToken,
    createdAt: new Date().toISOString()
  };

  const json = JSON.stringify(backup, null, 2);

  // Generate filename: sanitize album title
  const titleSlug = toFileNamePart(albumTitle, { maxLength: 30, fallback: 'untitled' });
  const feedIdPrefix = feedId.slice(0, 8);
  const filename = `msp-feed-backup-${titleSlug}-${feedIdPrefix}.json`;

  if (isTauri()) {
    const { save, message } = await import('@tauri-apps/plugin-dialog');
    const { writeTextFile } = await import('@tauri-apps/plugin-fs');
    try {
      const path = await save({ defaultPath: filename, filters: [{ name: 'JSON Backup', extensions: ['json'] }] });
      if (!path) return false;
      await writeTextFile(path, json);
      return true;
    } catch (e) {
      // Tauri rejects with the text itself, not with an Error.
      const reason = typeof e === 'string' ? e : extractErrorMessage(e, 'unknown error');
      await message(`Could not save the backup file: ${reason}`, { title: 'MSP', kind: 'error' });
      return false;
    }
  }

  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return true;
}

// ============================================
// Nostr-authenticated API functions
// ============================================

/**
 * Create a hosted feed with Nostr authentication (for logged-in users)
 * The feed will be linked to the user's Nostr identity
 */
export async function createHostedFeedWithNostr(
  xml: string,
  title: string,
  podcastGuid: string,
  editToken?: string,
  isDraft?: boolean
): Promise<CreateFeedResponse> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  // Add Nostr auth if available
  if (hasSigner()) {
    const url = resolveApiUrl('/api/hosted');
    headers['Authorization'] = await createAdminAuthHeader(url, 'POST');
  }

  const response = await apiFetch('/api/hosted', {
    method: 'POST',
    headers,
    body: JSON.stringify({ xml, title, podcastGuid, editToken, isDraft })
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to create feed' }));
    throw new HostedFeedError(error.error || 'Failed to create feed', response.status);
  }

  return response.json();
}

/**
 * Update a hosted feed with Nostr authentication
 */
export async function updateHostedFeedWithNostr(
  feedId: string,
  xml: string,
  title: string,
  isDraft?: boolean
): Promise<UpdateFeedResponse> {
  if (!hasSigner()) {
    throw new Error('Not logged in with Nostr');
  }

  const url = resolveApiUrl(`/api/hosted/${feedId}`);
  const authHeader = await createAdminAuthHeader(url, 'PUT');

  const response = await apiFetch(`/api/hosted/${feedId}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': authHeader
    },
    body: JSON.stringify({ xml, title, isDraft })
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to update feed' }));
    throw new HostedFeedError(error.error || 'Failed to update feed', response.status);
  }

  return response.json();
}

// ============================================
// Email-session-authenticated API functions
// ============================================

/**
 * Create a hosted feed authenticated by the current email session (if any).
 * Falls back to an anonymous create when not logged in with email.
 */
export async function createHostedFeedWithEmail(
  xml: string,
  title: string,
  podcastGuid: string,
  editToken?: string,
  isDraft?: boolean
): Promise<CreateFeedResponse> {
  const response = await apiFetch('/api/hosted', {
    method: 'POST',
    headers: withEmailAuth({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ xml, title, podcastGuid, editToken, isDraft })
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to create feed' }));
    throw new HostedFeedError(error.error || 'Failed to create feed', response.status);
  }

  return response.json();
}

/**
 * Update a hosted feed using the current email session.
 */
export async function updateHostedFeedWithEmail(
  feedId: string,
  xml: string,
  title: string,
  isDraft?: boolean
): Promise<UpdateFeedResponse> {
  if (!isEmailLoggedIn()) {
    throw new Error('Not logged in with email');
  }

  const response = await apiFetch(`/api/hosted/${feedId}`, {
    method: 'PUT',
    headers: withEmailAuth({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ xml, title, isDraft })
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to update feed' }));
    throw new HostedFeedError(error.error || 'Failed to update feed', response.status);
  }

  return response.json();
}

/**
 * Delete a hosted feed using the current email session.
 */
export async function deleteHostedFeedWithEmail(feedId: string): Promise<void> {
  if (!isEmailLoggedIn()) {
    throw new Error('Not logged in with email');
  }

  const response = await apiFetch(`/api/hosted/${feedId}`, {
    method: 'DELETE',
    headers: withEmailAuth()
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to delete feed' }));
    throw new HostedFeedError(error.error || 'Failed to delete feed', response.status);
  }
}

interface LinkNostrResponse {
  success: boolean;
  message: string;
  pubkey: string;
}

/**
 * Link a Nostr identity to an existing feed
 * Requires both the edit token (proves ownership) and Nostr auth (identity to link)
 */
export async function linkNostrToFeed(
  feedId: string,
  editToken: string
): Promise<LinkNostrResponse> {
  if (!hasSigner()) {
    throw new Error('Not logged in with Nostr');
  }

  const url = resolveApiUrl(`/api/hosted/${feedId}`);
  const authHeader = await createAdminAuthHeader(url, 'PATCH');

  const response = await apiFetch(`/api/hosted/${feedId}`, {
    method: 'PATCH',
    headers: {
      'X-Edit-Token': editToken,
      'Authorization': authHeader
    }
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to link Nostr identity' }));
    throw new HostedFeedError(error.error || 'Failed to link Nostr identity', response.status);
  }

  return response.json();
}
