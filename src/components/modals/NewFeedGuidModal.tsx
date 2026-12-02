import { ModalWrapper } from './ModalWrapper';
import '../Editor/TrackGuid.css';

interface NewFeedGuidModalProps {
  isOpen: boolean;
  isVideo: boolean;
  /** False for an imported feed without one, which is most likely the user's own. */
  hasGuid: boolean;
  trackCount: number;
  onRenew: (withTracks: boolean) => void;
  onCancel: () => void;
}

/**
 * Asks before a feed gets a new GUID, and offers to renew the track GUIDs too. A
 * new album made from an old feed needs both; the same album under a new feed
 * GUID must keep the track GUIDs, or apps show every song again.
 */
export function NewFeedGuidModal({ isOpen, isVideo, hasGuid, trackCount, onRenew, onCancel }: NewFeedGuidModalProps) {
  const feed = isVideo ? 'video feed' : 'album';
  const item = isVideo ? 'video' : 'track';
  const one = trackCount === 1;
  return (
    <ModalWrapper
      isOpen={isOpen}
      onClose={onCancel}
      title="New feed GUID"
      className="confirm-modal new-feed-guid-modal"
      footer={
        <div className="new-feed-guid-footer">
          {trackCount > 0 && (
            <button type="button" className={`btn ${hasGuid ? 'btn-primary' : 'btn-secondary'}`} onClick={() => onRenew(true)}>
              Feed and {item} GUIDs
            </button>
          )}
          <button type="button" className={`btn ${hasGuid && trackCount > 0 ? 'btn-secondary' : 'btn-primary'}`} onClick={() => onRenew(false)}>
            Feed GUID only
          </button>
          <div className="new-feed-guid-spacer" />
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            Cancel
          </button>
        </div>
      }
    >
      <div className="new-feed-guid">
        <p>
          {hasGuid
            ? `Apps will see a new feed. Do this only to make a new ${feed} from this one.`
            : 'This feed has no GUID yet.'}
        </p>
        {trackCount > 0 && (
          <>
            <p>
              <strong>New {feed}?</strong> {hasGuid ? 'Replace' : 'Change'} the {item} {one ? 'GUID' : 'GUIDs'} too. If you
              keep {one ? 'it' : 'them'}, apps can mix up the new {one ? `${item} with the old one` : `${item}s with the old ones`}.
            </p>
            <p>
              <strong>Same {feed}?</strong> {hasGuid ? 'Replace' : 'Make'} the feed GUID only. If you change
              the {item} {one ? 'GUID' : 'GUIDs'}, apps show {one ? `a published ${item} as a new episode` : `published ${item}s as new episodes`}.
            </p>
          </>
        )}
      </div>
    </ModalWrapper>
  );
}
