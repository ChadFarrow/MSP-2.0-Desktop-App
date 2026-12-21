// Blob-backed storage for email magic-link auth.
//
// Two namespaces, both stored as public Vercel Blobs (the SDK has no private mode) but with
// UNGUESSABLE pathnames so they're effectively private:
//   accounts/links/<sha256(rawToken)>.json  — single-use magic-link records, deleted on redeem.
//       Path entropy = 256-bit random token hash. Content carries only emailHash (never raw email).
//   accounts/feeds/<accountIndexKey>.json    — per-account feed list. Path = keyed HMAC of the
//       emailHash (unguessable without the server key).
//   accounts/index/<emailHash>.json          — its old place, read until the move is done
//       (accountIndexMove.ts; docs/claude/hosting-and-indexing.md). Nothing new is written there.
// External callers cannot list() (needs BLOB_READ_WRITE_TOKEN) and cannot guess the store
// subdomain + high-entropy path, so neither namespace is enumerable.
import { put, list, del } from '@vercel/blob';
import { randomBytes } from 'crypto';
import { hashToken } from './feedUtils.js';
import { accountIndexKey } from './emailAuth.js';

export type MagicLinkPurpose = 'login' | 'claim';

export interface MagicLinkRecord {
  emailHash: string;
  purpose: MagicLinkPurpose;
  feedId?: string;
  /** `createdAt` of the feed's record when a claim link was asked for: it names that feed, not a later one with its GUID. */
  feedCreatedAt?: string;
  createdAt: number;
  expiresAt: number;
}

export interface AccountIndex {
  emailHash: string;
  feedIds: string[];
  updatedAt: number;
}

/** 32 bytes of CSPRNG, base64url — the raw token that travels in the emailed link URL. */
export function generateLinkToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Blob path for a magic-link record, keyed by the token's hash (raw token never stored). */
export function linkBlobPath(rawToken: string): string {
  return `accounts/links/${hashToken(rawToken)}.json`;
}

export const INDEX_PREFIX = 'accounts/feeds/';
export const OLD_INDEX_PREFIX = 'accounts/index/';

/** Blob path for an account's feed index. */
export function indexBlobPath(emailHashHex: string): string {
  return `${INDEX_PREFIX}${accountIndexKey(emailHashHex)}.json`;
}

/** Where that index was before the move. */
export function oldIndexBlobPath(emailHashHex: string): string {
  return `${OLD_INDEX_PREFIX}${emailHashHex}.json`;
}

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const text = await response.text();
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
}

/**
 * Create a single-use magic-link record and return the raw token to embed in the email URL.
 */
export async function storeMagicLink(params: {
  emailHash: string;
  purpose: MagicLinkPurpose;
  feedId?: string;
  feedCreatedAt?: string;
  ttlMs: number;
}): Promise<string> {
  const rawToken = generateLinkToken();
  const now = Date.now();
  const record: MagicLinkRecord = {
    emailHash: params.emailHash,
    purpose: params.purpose,
    feedId: params.feedId,
    feedCreatedAt: params.feedCreatedAt,
    createdAt: now,
    expiresAt: now + params.ttlMs
  };
  await put(linkBlobPath(rawToken), JSON.stringify(record), {
    access: 'public',
    contentType: 'application/json',
    addRandomSuffix: false,
    allowOverwrite: true
  });
  return rawToken;
}

/**
 * Redeem a magic-link token: validate it exists and is unexpired, then DELETE it (single-use).
 * Returns the record, or null if missing/expired. Deletes expired records as a side effect.
 */
export async function redeemMagicLink(rawToken: string): Promise<MagicLinkRecord | null> {
  const path = linkBlobPath(rawToken);
  const { blobs } = await list({ prefix: path });
  const blob = blobs.find(b => b.pathname === path);
  if (!blob) return null;

  const record = await fetchJson<MagicLinkRecord>(blob.url);
  // Always delete on lookup — single-use semantics, and expired records get cleaned up.
  await del(blob.url).catch(() => { /* best-effort */ });

  if (!record || Date.now() > record.expiresAt) return null;
  return record;
}

/**
 * Read one index file. Throws when it cannot be read: a list that is there but unreadable
 * must never count as empty, or the next write would replace it.
 */
export async function readIndexFile(url: string): Promise<AccountIndex> {
  const index = await fetchJson<AccountIndex>(url);
  if (!index || !Array.isArray(index.feedIds)) throw new Error('Account index could not be read');
  return index;
}

async function readIndexAt(path: string): Promise<string[] | null> {
  const { blobs } = await list({ prefix: path });
  const blob = blobs.find(b => b.pathname === path);
  return blob ? (await readIndexFile(blob.url)).feedIds : null;
}

/** The account's list in its place and in its old one. Null: no file there. */
async function readBothPlaces(emailHashHex: string) {
  const [current, old] = await Promise.all([
    readIndexAt(indexBlobPath(emailHashHex)),
    readIndexAt(oldIndexBlobPath(emailHashHex))
  ]);
  return { current, old };
}

export const mergeFeedIds = (...lists: (string[] | null)[]): string[] =>
  Array.from(new Set(lists.flatMap(ids => ids ?? [])));

/** Read an account's feed index (empty list if none). */
export async function getAccountFeedIds(emailHashHex: string): Promise<string[]> {
  const { current, old } = await readBothPlaces(emailHashHex);
  return mergeFeedIds(current, old);
}

export async function writeAccountIndex(
  path: string,
  emailHashHex: string,
  feedIds: string[],
  { allowOverwrite = true }: { allowOverwrite?: boolean } = {}
): Promise<void> {
  const index: AccountIndex = {
    emailHash: emailHashHex,
    feedIds: mergeFeedIds(feedIds),
    updatedAt: Date.now()
  };
  await put(path, JSON.stringify(index), {
    access: 'public',
    contentType: 'application/json',
    addRandomSuffix: false,
    allowOverwrite
  });
}

/** Add a feedId to an account's index (idempotent). */
export async function addFeedToAccount(emailHashHex: string, feedId: string): Promise<void> {
  const { current, old } = await readBothPlaces(emailHashHex);
  if (current?.includes(feedId)) return;
  await writeAccountIndex(indexBlobPath(emailHashHex), emailHashHex, mergeFeedIds(current, old, [feedId]));
}

/** Remove a feedId from an account's index (idempotent), in each place that has it. */
export async function removeFeedFromAccount(emailHashHex: string, feedId: string): Promise<void> {
  const { current, old } = await readBothPlaces(emailHashHex);
  for (const [path, ids] of [[indexBlobPath(emailHashHex), current], [oldIndexBlobPath(emailHashHex), old]] as const) {
    if (ids?.includes(feedId)) await writeAccountIndex(path, emailHashHex, ids.filter(id => id !== feedId));
  }
}
