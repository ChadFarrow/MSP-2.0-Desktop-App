import type { VercelRequest, VercelResponse } from '@vercel/node';
import { MOVE_STEPS, moveAccountIndex, type MoveStep } from '../_utils/accountIndexMove.js';
import { timingSafeEqualString } from '../_utils/feedUtils.js';

/**
 * The move of the account feed lists, one step per call (tools/move-account-index.mjs).
 * GET counts and writes nothing. POST { step } does one step. Both answer with counts only.
 *
 * It runs here because the new paths need MSP_EMAIL_HASH_KEY, which only the server has.
 * The admin key is the one way in: an admin's Nostr event is not bound to a URL or a method
 * (docs/claude/api-security.md), which is not enough for an endpoint that deletes files.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const key = process.env.MSP_ADMIN_KEY;
  const presented = req.headers['x-admin-key'];
  if (!key || typeof presented !== 'string' || !timingSafeEqualString(presented, key)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  // A preview has the same store, but its key can be another one: its paths would be wrong there.
  if (process.env.VERCEL_ENV === 'preview') {
    return res.status(403).json({ error: 'The move runs on production only' });
  }

  const step = req.method === 'GET' ? 'count' : (req.body as { step?: unknown } | undefined)?.step;
  if (step !== 'count' && !MOVE_STEPS.includes(step as MoveStep)) {
    return res.status(400).json({ error: `step must be one of: ${MOVE_STEPS.join(', ')}` });
  }

  try {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(await moveAccountIndex(step as 'count' | MoveStep));
  } catch (err) {
    console.error('account index move error:', err instanceof Error ? err.message : err);
    return res.status(500).json({ error: 'The step did not finish. Run it again.' });
  }
}
