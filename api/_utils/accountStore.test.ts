import { describe, it, expect, vi, afterEach } from 'vitest';
import { generateLinkToken, linkBlobPath, indexBlobPath } from './accountStore';
import { hashToken } from './feedUtils';

describe('generateLinkToken', () => {
  it('produces a URL-safe token of meaningful length', () => {
    const token = generateLinkToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/); // base64url
    expect(token.length).toBeGreaterThanOrEqual(40); // 32 bytes -> ~43 chars
  });

  it('produces a unique token each call', () => {
    const tokens = new Set(Array.from({ length: 100 }, () => generateLinkToken()));
    expect(tokens.size).toBe(100);
  });
});

describe('blob path helpers', () => {
  it('derives the link blob path from the token hash (never the raw token)', () => {
    const token = generateLinkToken();
    const path = linkBlobPath(token);
    expect(path).toBe(`accounts/links/${hashToken(token)}.json`);
    expect(path).not.toContain(token); // raw token never appears in the path
  });

  afterEach(() => { vi.unstubAllEnvs(); });

  it('derives the account index path from the emailHash and the server key', () => {
    const hash = 'deadbeef'.repeat(8);
    vi.stubEnv('MSP_EMAIL_HASH_KEY', 'key-one');
    const path = indexBlobPath(hash);
    expect(path).toMatch(/^accounts\/feeds\/[0-9a-f]{64}\.json$/);
    expect(path).not.toContain(hash);
    expect(indexBlobPath(hash)).toBe(path);
    expect(indexBlobPath('0'.repeat(64))).not.toBe(path);
    vi.stubEnv('MSP_EMAIL_HASH_KEY', 'key-two');
    expect(indexBlobPath(hash)).not.toBe(path);
  });
});
