import type { Track } from '../../types/feed';
import { formatMegabytes, isGuessedSize } from '../../utils/enclosureSize';
import { CheckSizeButton } from '../CheckSizeButton';

interface EnclosureSizeNoteProps {
  track: Track;
  /** "Track 3" */
  label: string;
  onCheck: () => Promise<boolean>;
}

/** Under a track's media URL, when its file size is a guess. */
export function EnclosureSizeNote({ track, label, onCheck }: EnclosureSizeNoteProps) {
  if (!isGuessedSize(track)) return null;
  return (
    <div className="media-note media-note--warning">
      <span>
        ⚠ File size {formatMegabytes(track.enclosureLength)}: this size is a guess. MSP could not read the real size of the file.
      </span>
      {/* Keyed on the file, so "still can't read" is not shown for the next one. */}
      <CheckSizeButton key={track.enclosureUrl} label={label} onCheck={onCheck} />
    </div>
  );
}
