// Frontend client for email magic-link auth (the non-Nostr feed-ownership path).
import { emailSessionStorage, type EmailSessionInfo } from './storage';

/**
 * When the session's JWT ends, in ms, or null when it does not say. The server checks
 * the signature and the end; this only reads the date.
 */
function sessionEndsAt(session: string): number | null {
  try {
    const payload = session.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const exp: unknown = JSON.parse(atob(payload)).exp;
    return typeof exp === 'number' ? exp * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * Current stored session, or null. One that has ended counts as signed out, so the
 * app asks for a new sign-in and does not promise an owner the server will refuse.
 */
export function getEmailSession(): EmailSessionInfo | null {
  const info = emailSessionStorage.load();
  if (!info?.session) return null;
  const endsAt = sessionEndsAt(info.session);
  return endsAt !== null && endsAt <= Date.now() ? null : info;
}

export function isEmailLoggedIn(): boolean {
  return getEmailSession() !== null;
}

export function setEmailSession(info: EmailSessionInfo): void {
  emailSessionStorage.save(info);
}

export function clearEmailSession(): void {
  emailSessionStorage.clear();
}

/** Merge the X-Email-Session header into a headers object when logged in. */
export function withEmailAuth(headers: Record<string, string> = {}): Record<string, string> {
  const session = getEmailSession()?.session;
  return session ? { ...headers, 'X-Email-Session': `Bearer ${session}` } : headers;
}

/**
 * Request a magic link. Always resolves on a 200 (enumeration-safe); throws only on
 * transport/validation errors so the UI can show "check your inbox" without leaking
 * whether the address exists.
 */
export async function requestMagicLink(
  email: string,
  opts: { purpose?: 'login' | 'claim'; feedId?: string; editToken?: string } = {}
): Promise<void> {
  const response = await fetch('/api/auth/magic-link', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, ...opts })
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({ error: 'Failed to send link' }));
    throw new Error(err.error || 'Failed to send link');
  }
}

/**
 * Redeem a magic-link token. On success, persists the session and returns it.
 */
export async function verifyMagicLink(token: string): Promise<EmailSessionInfo> {
  const response = await fetch('/api/auth/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token })
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({ error: 'Invalid or expired link' }));
    throw new Error(err.error || 'Invalid or expired link');
  }
  const data = await response.json() as { session: string; emailHash: string };
  const info: EmailSessionInfo = {
    session: data.session,
    emailHash: data.emailHash,
    createdAt: Date.now()
  };
  emailSessionStorage.save(info);
  return info;
}
