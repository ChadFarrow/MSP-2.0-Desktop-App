import { useId } from 'react';
import type { Track } from '../../types/feed';
import { FIELD_INFO } from '../../data/fieldInfo';
import { describeGuidMatch, type GuidMatch } from '../../utils/knownFeeds';
import { InfoIcon } from '../InfoIcon';
import './TrackGuid.css';

interface TrackGuidFieldProps {
  track: Track;
  /** "Track 3", for the button's name. */
  label: string;
  isVideo: boolean;
  /** Set when the GUID belongs to a track of another known feed. */
  match?: GuidMatch;
  onNew: () => void;
}

/**
 * A track's GUID: shown, never typed. Apps recognize a published track by it, so
 * the only way to change it is the button, which asks first (the Editor's
 * ConfirmModal) and says beside it what a new GUID does.
 */
export function TrackGuidField({ track, label, isVideo, match, onNew }: TrackGuidFieldProps) {
  const id = useId();
  const word = isVideo ? 'video' : 'track';
  return (
    <div className="form-group full-width">
      <label className="form-label" htmlFor={id}>{isVideo ? 'Video' : 'Track'} GUID<InfoIcon text={FIELD_INFO.trackGuid} /></label>
      <div className="track-guid-row">
        <input
          id={id}
          type="text"
          className="form-input"
          value={track.guid || ''}
          placeholder="No GUID"
          readOnly
          aria-describedby={match ? `${id}-hint ${id}-warning` : `${id}-hint`}
        />
        <button
          type="button"
          className="btn btn-secondary btn-small"
          title={`Make a new ${word} GUID`}
          aria-label={`Make a new GUID for ${label}`}
          onClick={onNew}
        >
          New
        </button>
      </div>
      <p className="track-guid-hint" id={`${id}-hint`}>
        Already published? Keep this GUID. With a new one, apps show this {word} as a new episode.
      </p>
      {match && (
        <p className="track-guid-warning" id={`${id}-warning`}>
          ⚠ Same GUID as {describeGuidMatch(match, isVideo)}. Apps can mix up the two.{' '}
          Is this a new {word}? Press New. Is it the same {word}? Keep this GUID.
        </p>
      )}
    </div>
  );
}

interface TrackGuidBannerProps {
  /** The matching tracks' positions in the list, from 0. */
  indexes: number[];
  isVideo: boolean;
  onNew: () => void;
  /** The same album under a new feed GUID: these GUIDs are its own, so the warning goes. */
  onKeep: () => void;
}

/** At the top of the track list: which tracks share a GUID with another feed. Shows when the rows are collapsed too. */
export function TrackGuidBanner({ indexes, isVideo, onNew, onKeep }: TrackGuidBannerProps) {
  if (indexes.length === 0) return null;
  const one = indexes.length === 1;
  const word = isVideo ? 'Video' : 'Track';
  const feed = isVideo ? 'video feed' : 'album';
  return (
    <div className="track-guid-warning track-guid-banner">
      <span role="status">
        ⚠ {word}{one ? '' : 's'} {listNumbers(indexes)} {one ? 'has' : 'have'} the GUID of a {word.toLowerCase()} in another feed.{' '}
        New {feed}? Make {one ? 'a new GUID' : 'new GUIDs'}. Same {feed}? Keep {one ? 'it' : 'them'}.
      </span>
      <div className="track-guid-banner-actions">
        <button type="button" className="btn btn-secondary btn-small" onClick={onNew}>
          {one ? 'Make a new GUID' : `Make ${indexes.length} new GUIDs`}
        </button>
        <button type="button" className="btn btn-secondary btn-small" onClick={onKeep}>
          {one ? 'Keep it' : 'Keep them'}
        </button>
      </div>
    </div>
  );
}

// "1", "1 and 3", "1, 2, 3, 4, 5 and 7 more"
const NUMBERS_SHOWN = 5;
function listNumbers(indexes: number[]): string {
  const numbers = indexes.map(i => String(i + 1));
  if (numbers.length > NUMBERS_SHOWN + 1) {
    return `${numbers.slice(0, NUMBERS_SHOWN).join(', ')} and ${numbers.length - NUMBERS_SHOWN} more`;
  }
  return numbers.length === 1 ? numbers[0] : `${numbers.slice(0, -1).join(', ')} and ${numbers[numbers.length - 1]}`;
}
