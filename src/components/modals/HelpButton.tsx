import './HelpButton.css';

/** The "i" beside a dialog's title. It opens a second dialog that explains the choices. */
export function HelpButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="import-help-icon" onClick={onClick} title={label} aria-label={label}>
      i
    </button>
  );
}
