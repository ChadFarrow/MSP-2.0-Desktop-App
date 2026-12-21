// The move of the account feed lists from accounts/index/<emailHash>.json to
// accounts/feeds/<accountIndexKey>.json (docs/claude/hosting-and-indexing.md, "Moving the account
// index"). Delete this file, its endpoint and its tool, and the old place in accountStore.ts, when
// the move is done.
//
// Every step can run again: it looks at what the store holds now and does what is left. The code
// reads both places, so an account's list is complete before, between and after the steps.
import { del, list } from '@vercel/blob';
import {
  INDEX_PREFIX,
  OLD_INDEX_PREFIX,
  indexBlobPath,
  mergeFeedIds,
  oldIndexBlobPath,
  readIndexFile,
  writeAccountIndex
} from './accountStore.js';
import { listAll, type BlobFile } from './blobList.js';

export const MOVE_STEPS = ['copy', 'delete-old', 'restore-old'] as const;
export type MoveStep = (typeof MOVE_STEPS)[number];

/** Counts only: no hash, no feed and no path leaves the server. */
export interface MoveReport {
  step: 'count' | MoveStep;
  /** Files in the old and in the new place, before the step. */
  old: number;
  new: number;
  /** Accounts whose old file has something that the new one lacks. */
  toCopy: number;
  /** Accounts whose old file can go: the new one has all of it. */
  toDelete: number;
  /** Accounts whose new file has something that the old one lacks (the way back). */
  toRestore: number;
  /** Accounts that were written in the last two minutes: left alone, run the step again. */
  recent: number;
  /** Files that could not be read, or that are not at their own path: left alone. */
  unreadable: number;
  /** Accounts that the step changed, and those it left because the store refused or a save came between. */
  changed?: number;
  failed?: number;
}

/** The CDN can serve the older copy of a file for 60 s after a write. */
const SETTLE_MS = 2 * 60_000;
const AT_A_TIME = 10;
const OLD_PATH = /^accounts\/index\/([0-9a-f]{64})\.json$/;

interface Place { file: BlobFile; feedIds: string[] }
interface Account { emailHash: string; old?: Place; current?: Place }

async function inBatches<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += AT_A_TIME) {
    await Promise.all(items.slice(i, i + AT_A_TIME).map(work));
  }
}

/** Is the file as it was when it was read? list() has no delay. No place: is there still no file? */
async function isUnchanged(place: Place | undefined, path: string): Promise<boolean> {
  const { blobs } = await list({ prefix: path });
  const now = blobs.find(b => b.pathname === path);
  return now?.uploadedAt.getTime() === place?.file.uploadedAt.getTime();
}

const lacks = (place: Place | undefined, other: Place) =>
  !place || other.feedIds.some(id => !place.feedIds.includes(id));

export async function moveAccountIndex(step: 'count' | MoveStep): Promise<MoveReport> {
  const [oldFiles, newFiles] = await Promise.all([listAll(OLD_INDEX_PREFIX), listAll(INDEX_PREFIX)]);
  const accounts = new Map<string, Account>();
  const unreadable = new Set<string>();

  const read = async (file: BlobFile, place: 'old' | 'current') => {
    try {
      const index = await readIndexFile(file.url);
      const emailHash = place === 'old' ? OLD_PATH.exec(file.pathname)?.[1] : index.emailHash;
      if (!emailHash || (place === 'current' && indexBlobPath(emailHash) !== file.pathname)) throw new Error('not its own path');
      const account = accounts.get(emailHash) ?? { emailHash };
      account[place] = { file, feedIds: index.feedIds };
      accounts.set(emailHash, account);
    } catch {
      unreadable.add(file.pathname);
    }
  };
  await inBatches(oldFiles, file => read(file, 'old'));
  await inBatches(newFiles, file => read(file, 'current'));

  // An account with a file that could not be read is not complete: leave it alone.
  const whole = [...accounts.values()].filter(a =>
    !unreadable.has(indexBlobPath(a.emailHash)) && !unreadable.has(oldIndexBlobPath(a.emailHash)));
  const isRecent = (a: Account) => [a.old, a.current].some(p => p && Date.now() - p.file.uploadedAt.getTime() < SETTLE_MS);
  const settled = whole.filter(a => !isRecent(a));

  const todo: Record<MoveStep, Account[]> = {
    copy: settled.filter(a => a.old && lacks(a.current, a.old)),
    'delete-old': settled.filter(a => a.old && !lacks(a.current, a.old)),
    'restore-old': settled.filter(a => a.current && lacks(a.old, a.current))
  };
  const report: MoveReport = {
    step,
    old: oldFiles.length,
    new: newFiles.length,
    toCopy: todo.copy.length,
    toDelete: todo['delete-old'].length,
    toRestore: todo['restore-old'].length,
    recent: whole.length - settled.length,
    unreadable: unreadable.size
  };
  if (step === 'count') return report;

  let changed = 0;
  let failed = 0;
  await inBatches(todo[step], async ({ emailHash, old, current }) => {
    try {
      const same = await Promise.all([
        isUnchanged(old, oldIndexBlobPath(emailHash)),
        isUnchanged(current, indexBlobPath(emailHash))
      ]);
      if (same.includes(false)) throw new Error('saved since it was read');
      const all = mergeFeedIds(old?.feedIds ?? null, current?.feedIds ?? null);
      // A file that is not there yet is never overwritten: a save can make it at this moment.
      if (step === 'copy') await writeAccountIndex(indexBlobPath(emailHash), emailHash, all, { allowOverwrite: !!current });
      else if (step === 'restore-old') await writeAccountIndex(oldIndexBlobPath(emailHash), emailHash, all, { allowOverwrite: !!old });
      else if (old) await del(old.file.url);
      changed += 1;
    } catch {
      failed += 1;
    }
  });
  return { ...report, changed, failed };
}
