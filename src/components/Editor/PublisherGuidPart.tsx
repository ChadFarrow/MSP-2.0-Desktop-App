import { useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { PublisherReference } from '../../types/feed';
import type { PublisherFind } from '../../utils/publisherFind';
import { isUuidGuid } from '../../utils/feedChecks';
import { sameGuid } from '../../utils/publisherParties';
import { FIELD_INFO } from '../../data/fieldInfo';
import { BetaTag } from '../BetaTag';
import { FieldLabel } from '../FieldLabel';
import { LiveStatus } from '../LiveStatus';
import './PublisherGuidPart.css';

const note = (color: string) => ({ color, fontSize: '12px', marginTop: '6px', marginBottom: 0 });
const WARNING = 'var(--warning-color, #f59e0b)';

/**
 * What MSP found out about one publisher feed, and its GUID as a field (beta).
 * It stands under the feed URL of the primary publisher and of each other one.
 *
 * Nothing here changes a GUID by itself: a GUID that was found and is not the one
 * in the release is offered with a button. The field shows when Podcast Index did
 * not confirm the GUID, and stays while the person types in it. Text that does not have the form of a GUID stays in the
 * field and out of the feed.
 *
 * Give it a `key` from the feed URL, so text typed for one feed never stays
 * behind for the next.
 */
export function PublisherGuidPart({
  party,
  find,
  name,
  statusId,
  inBetaField = false,
  onGuid,
  children,
}: {
  party: PublisherReference;
  /** Undefined when nobody looked the feed up yet. */
  find: PublisherFind | undefined;
  /** The name of the field, when the label alone does not say which publisher it is. */
  name?: string;
  statusId?: string;
  inBetaField?: boolean;
  onGuid: (feedGuid: string) => void;
  /** Shown under the text when Podcast Index does not have the feed. */
  children?: ReactNode;
}) {
  const fieldId = useId();
  const statusRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<{ text: string; sent: string } | null>(null);

  const stated = party.feedGuid?.trim() ?? '';
  // The typed text counts only while the release holds what this field gave it.
  const text = draft && draft.sent === party.feedGuid ? draft.text : party.feedGuid ?? '';
  const formError = text.trim() !== '' && !isUuidGuid(text.trim());

  const type = (next: string) => {
    const sent = isUuidGuid(next.trim()) ? next.trim() : '';
    setDraft({ text: next, sent });
    if (sent !== party.feedGuid) onGuid(sent);
  };

  const found = find?.status === 'found' ? find : null;
  const confirmed = !!found && sameGuid(found.feed.feedGuid, stated);
  const notInIndex = found?.source === 'feed' || find?.status === 'missing';
  // Not while an address is half typed.
  const hasUrl = /^https?:\/\//i.test(party.feedUrl?.trim() ?? '');
  const showField = hasUrl && find?.status !== 'loading' && (!!draft || !(confirmed && found.source === 'index'));
  const title = found?.feed.title || 'Publisher Feed';

  return (
    <>
      <div ref={statusRef} tabIndex={-1}>
        <LiveStatus id={statusId} atomic={false}>
          {!find && !stated && hasUrl && (
            <p style={note('inherit')}>
              Look up the feed, or type its GUID. Apps need the GUID to confirm the link.
            </p>
          )}
          {!party.feedUrl?.trim() && stated && <p style={note('var(--success)')}>✓ GUID {stated}</p>}
          {find?.status === 'loading' && <p style={note('inherit')}>Looking up the feed...</p>}
          {find?.status === 'error' && (
            <p style={note(WARNING)}>⚠ {find.error.replace(/\.?$/, '.')} You can type the GUID below.</p>
          )}
          {find?.status === 'missing' && (
            <p style={note(stated ? 'inherit' : WARNING)}>
              {stated ? '' : '⚠ '}Podcast Index does not have this feed, and MSP could not read its GUID from the
              feed: {find.reason}. {stated ? 'This release keeps the GUID below.' : 'Check the address, or type the GUID below.'}
            </p>
          )}
          {found && confirmed && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '8px' }}>
              {found.feed.image && (
                <img
                  src={found.feed.image}
                  alt=""
                  style={{ width: '40px', height: '40px', borderRadius: '4px', objectFit: 'cover' }}
                />
              )}
              <p style={{ ...note('var(--success)'), margin: 0 }}>✓ Found: {title}</p>
            </div>
          )}
          {found && !confirmed && (
            <>
              <p style={note(stated ? WARNING : 'inherit')}>
                {stated
                  ? `⚠ ${found.source === 'index' ? 'Podcast Index' : 'The feed itself'} gives another GUID for "${title}": ${found.feed.feedGuid}. This release keeps the GUID that it has.`
                  : `Found: ${title}. This release does not have its GUID yet: ${found.feed.feedGuid}`}
              </p>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setDraft(null);
                  onGuid(found.feed.feedGuid);
                  // The button goes away with the press.
                  statusRef.current?.focus();
                }}
                style={{ fontSize: '12px', padding: '6px 12px', marginTop: '6px' }}
              >
                Use this GUID
              </button>
            </>
          )}
          {found?.source === 'feed' && (
            <p style={note('inherit')}>
              Podcast Index does not have this feed. MSP read the GUID from the feed itself.
            </p>
          )}
          {found?.source === 'feed' && found.medium !== 'publisher' && (
            <p style={note(WARNING)}>
              ⚠ This feed does not say that it is a publisher feed (its medium
              is {found.medium ? `"${found.medium}"` : 'not stated'}). Check the address.
            </p>
          )}
          {notInIndex && children}
        </LiveStatus>
      </div>
      {showField && (
        <div className={inBetaField ? 'form-group' : 'form-group beta-field'} style={{ marginTop: '12px' }}>
          <FieldLabel htmlFor={fieldId} info={FIELD_INFO.publisherGuid}>
            Feed GUID{!inBetaField && <> <BetaTag /></>}
          </FieldLabel>
          <input
            id={fieldId}
            type="text"
            className="form-input"
            autoComplete="off"
            spellCheck={false}
            aria-label={name}
            aria-invalid={formError}
            aria-describedby={`${fieldId}-status`}
            placeholder="917393e3-1b1e-5cef-ace4-edaa54e1f810"
            value={text}
            onChange={e => type(e.target.value)}
            // Wide enough for the 36 characters.
            style={{ width: '100%', maxWidth: '26rem', ...(formError ? { borderColor: 'var(--error, #ef4444)' } : {}) }}
          />
          {text && <p className="publisher-guid-whole" aria-hidden="true">{text}</p>}
          <LiveStatus id={`${fieldId}-status`}>
            {formError && (
              <p style={note('var(--error, #ef4444)')}>
                ⚠ A GUID has 36 characters: 8-4-4-4-12, only 0 to 9 and a to f.
                {!stated && ' MSP does not write this one.'}
              </p>
            )}
          </LiveStatus>
        </div>
      )}
    </>
  );
}
