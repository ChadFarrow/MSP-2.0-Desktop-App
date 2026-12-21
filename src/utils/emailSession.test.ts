import { describe, it, expect, beforeEach, vi } from 'vitest';

let stored: { session: string; emailHash: string; createdAt: number } | null = null;
vi.mock('./storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./storage')>()),
  emailSessionStorage: { load: () => stored, save: () => true, clear: () => { stored = null; } }
}));

import { getEmailSession, isEmailLoggedIn, withEmailAuth } from './emailSession';

const jwt = (payload: unknown) => ['{"alg":"HS256"}', JSON.stringify(payload), 'signature']
  .map(part => btoa(part).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')).join('.');
const save = (session: string) => { stored = { session, emailHash: 'hash', createdAt: 1 }; };
const seconds = (fromNow: number) => Math.floor(Date.now() / 1000) + fromNow;

beforeEach(() => { stored = null; });

describe('the stored email session', () => {
  it('is signed in until its end', () => {
    save(jwt({ sub: 'hash', exp: seconds(60) }));
    expect(isEmailLoggedIn()).toBe(true);
    expect(getEmailSession()?.emailHash).toBe('hash');
    expect(withEmailAuth({ A: 'b' })).toEqual({ A: 'b', 'X-Email-Session': `Bearer ${stored!.session}` });
  });

  it('counts as signed out after its end, and is not sent', () => {
    save(jwt({ sub: 'hash', exp: seconds(-1) }));
    expect(isEmailLoggedIn()).toBe(false);
    expect(getEmailSession()).toBeNull();
    expect(withEmailAuth({ A: 'b' })).toEqual({ A: 'b' });
  });

  it('is left to the server when it does not say when it ends', () => {
    for (const session of [jwt({ sub: 'hash' }), 'not-a-token']) {
      save(session);
      expect(isEmailLoggedIn()).toBe(true);
    }
  });

  it('is signed out with no session', () => {
    expect(isEmailLoggedIn()).toBe(false);
  });
});
