import type { ValueRecipient } from '../types/feed';
import { isNostrKey } from './addressUtils';

/**
 * Validate that every value recipient has a usable split.
 *
 * Podcasting 2.0 splits are proportional, so a recipient left at 0 (or empty → NaN)
 * receives nothing and the remaining splits absorb all the sats — a silent way for an
 * artist's share to end up going entirely to the community-support recipients. This
 * returns a human-readable error for each offending recipient so the Save flow can block
 * submitting an incomplete feed to Podcast Index.
 *
 * A Nostr key as the address (a payee imported from Nostr Music whose profile names no
 * Lightning address) gets nothing either: no Lightning payment reaches it. Only the zap
 * tags of Nostr Music can name one.
 *
 * @param recipients the value block's recipients (undefined/empty → no errors)
 * @param label prefix for the message, e.g. "Value recipient" or "Track 2 value recipient"
 * @param nostrKeysPaid true for Nostr Music, where a Nostr key is a payee
 */
export function getValueRecipientErrors(
  recipients: ValueRecipient[] | undefined,
  label: string,
  nostrKeysPaid = false
): string[] {
  if (!recipients || recipients.length === 0) return [];

  const errors: string[] = [];
  recipients.forEach((recipient, index) => {
    const who = recipient.name?.trim() || recipient.address?.trim() || `#${index + 1}`;
    if (!Number.isFinite(recipient.split) || recipient.split <= 0) {
      errors.push(`${label} "${who}" needs a split %`);
    } else if (!nostrKeysPaid && isNostrKey(recipient.address?.trim() ?? '')) {
      errors.push(`${label} "${who}" needs a Lightning address (it has a Nostr key)`);
    }
  });
  return errors;
}
