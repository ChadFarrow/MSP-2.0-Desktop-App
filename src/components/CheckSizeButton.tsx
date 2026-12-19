import { useState } from 'react';
import './MediaNotes.css';

interface CheckSizeButtonProps {
  /** "Track 3", for the button's name. */
  label: string;
  /** Measure the file again; resolves to whether that worked. */
  onCheck: () => Promise<boolean>;
}

/**
 * "Check again" for a file size that is a guess. When it works the size is no
 * longer a guess, so whatever shows this button goes away with it.
 */
export function CheckSizeButton({ label, onCheck }: CheckSizeButtonProps) {
  const [status, setStatus] = useState<'idle' | 'checking' | 'failed'>('idle');
  const checking = status === 'checking';

  const check = async () => {
    setStatus('checking');
    setStatus(await onCheck() ? 'idle' : 'failed');
  };

  return (
    <span className="check-size">
      <button
        type="button"
        className="btn btn-secondary btn-small"
        aria-label={`Check again: the file size of ${label}`}
        disabled={checking}
        onClick={() => void check()}
      >
        {checking ? 'Checking…' : 'Check again'}
      </button>
      <span role="status">{status === 'failed' ? 'MSP still can’t read the size. The guess stays.' : ''}</span>
    </span>
  );
}
