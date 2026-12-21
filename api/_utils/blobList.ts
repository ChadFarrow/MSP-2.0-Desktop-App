import { list } from '@vercel/blob';

export interface BlobFile {
  pathname: string;
  url: string;
  uploadedAt: Date;
}

/** Every blob under a prefix. list() returns at most 1,000 per call, so page through it. */
export async function listAll(prefix: string): Promise<BlobFile[]> {
  const found: BlobFile[] = [];
  let cursor: string | undefined;
  do {
    const page = await list({ prefix, cursor });
    found.push(...page.blobs.map(b => ({ pathname: b.pathname, url: b.url, uploadedAt: b.uploadedAt })));
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return found;
}
