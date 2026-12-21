// Two panels of the Save dialog's "Host on MSP". The Desktop App fork has its own
// SaveModal.tsx and uses this file as it is.
import { useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { buildHostedUrl } from '../../utils/hostedFeed';

const panel: CSSProperties = { marginTop: '12px', padding: '12px', backgroundColor: 'var(--warning-bg)', borderRadius: '8px', border: '1px solid var(--warning)' };
const title: CSSProperties = { fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-primary)', margin: '0 0 6px' };
const body: CSSProperties = { fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0 0 10px' };
const small: CSSProperties = { fontSize: '0.75rem' };

function Text({ children }: { children: ReactNode }) {
  return <p style={body}>{children}</p>;
}

interface UnlinkQuestionProps {
  /** The signed-in account owns the feed, so it can be updated without the token. */
  accountOwnsIt: boolean;
  busy: boolean;
  /** Offers the backup file. False: the person did not save it. */
  onSaveToken: () => boolean | Promise<boolean>;
  onUnlink: () => void;
  onKeep: () => void;
}

/** Asked before Unlink deletes an edit token: MSP stores only its hash, so nobody can show it again. */
export function UnlinkQuestion({ accountOwnsIt, busy, onSaveToken, onUnlink, onKeep }: UnlinkQuestionProps) {
  const [saved, setSaved] = useState(false);
  return (
    <div role="group" aria-label="Unlink this feed?" style={panel}>
      <p style={title}>Unlink this feed?</p>
      <Text>
        This deletes the feed's edit token that is saved here, and MSP cannot show it to you again.{' '}
        {accountOwnsIt
          ? 'Your account owns this feed, so you can still update it when you are signed in.'
          : 'Without the token you cannot update or delete this feed, unless your email or Nostr account owns it.'}
        {' '}The feed itself stays online.
      </Text>
      <div role="status">
        <Text>
          {saved
            ? '✅ Backup file saved. Check that you have it, and keep it private: anyone who has it can change this feed.'
            : 'Save the token first. With the backup file you can link this feed again.'}
        </Text>
      </div>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <button
          className="btn btn-primary"
          style={small}
          autoFocus
          onClick={async () => { if (await onSaveToken()) setSaved(true); }}
        >
          {saved ? 'Save token again' : 'Save token'}
        </button>
        <button className="btn btn-danger" style={small} onClick={onUnlink} disabled={busy}>
          {saved ? 'Unlink' : 'Unlink without saving'}
        </button>
        <div style={{ flex: 1 }} />
        <button className="btn btn-secondary" style={small} onClick={onKeep}>
          Keep linked
        </button>
      </div>
    </div>
  );
}

interface OldUrlNoticeProps {
  feedId: string;
  reason: string;
  busy: boolean;
  onRetry: () => void;
}

/** The new address of a feed was saved and its old one was not. */
export function OldUrlNotice({ feedId, reason, busy, onRetry }: OldUrlNoticeProps) {
  return (
    <div role="alert" style={panel}>
      <p style={title}>⚠ The old URL was not updated</p>
      <Text>
        <code style={{ fontSize: '0.7rem', overflowWrap: 'anywhere' }}>{buildHostedUrl(feedId)}</code>
        {' '}can still show the earlier version. Reason: {reason.replace(/\.$/, '')}. You can try it again until you close this dialog.
      </Text>
      <button className="btn btn-secondary" style={small} onClick={onRetry} disabled={busy}>
        Try the old URL again
      </button>
    </div>
  );
}
