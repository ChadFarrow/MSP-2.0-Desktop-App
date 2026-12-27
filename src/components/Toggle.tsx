import { useId } from 'react';
import type { ReactNode } from 'react';
import { FieldNameContext } from './fieldName';
import './Toggle.css';

export function Toggle({ checked, onChange, label, labelSuffix }: {
  checked: boolean;
  onChange: (val: boolean) => void;
  label?: ReactNode;
  labelSuffix?: ReactNode;
}) {
  const labelId = useId();
  return (
    <div className="toggle-wrapper">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={label ? labelId : undefined}
        className={`toggle ${checked ? 'active' : ''}`}
        onClick={() => onChange(!checked)}
      >
        <span className="toggle-knob" />
      </button>
      {label && <span className="form-label" id={labelId}>{label}</span>}
      <FieldNameContext.Provider value={label ? labelId : undefined}>
        {labelSuffix}
      </FieldNameContext.Provider>
    </div>
  );
}
