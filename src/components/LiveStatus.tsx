import type { ReactNode } from 'react';
import './LiveStatus.css';

/**
 * Text that comes and goes while the person works (an error under a field, the
 * result of a button), read out by a screen reader when it comes. Render it
 * always and put the condition inside: a status that enters the page together
 * with its text is often not read out.
 *
 * `id` is for the aria-describedby of the field that the text is about.
 * `atomic={false}` is for a status that also holds a button: only the part that
 * changed is read out, and not the whole block again.
 */
export function LiveStatus({ id, atomic, children }: { id?: string; atomic?: boolean; children?: ReactNode }) {
  return <div className="live-status" id={id} role="status" aria-atomic={atomic}>{children}</div>;
}
