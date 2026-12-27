import { useId } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { FieldNameContext } from './fieldName';
import { InfoIcon } from './InfoIcon';
import './FieldLabel.css';

interface FieldLabelProps {
  /** The id of the field. Leave it out for a heading over several fields. */
  htmlFor?: string;
  /** An id for the text, for an aria-labelledby (a group of fields). */
  id?: string;
  /** The help text behind the "i". */
  info?: string;
  style?: CSSProperties;
  children: ReactNode;
}

/**
 * The visible name of a field, tied to the field, with its help icon. The icon
 * is a button, so it stands beside the <label> and not in it: in it, its name
 * would be read as a part of the field's name, and a click on the text would
 * press it.
 */
export function FieldLabel({ htmlFor, id, info, style, children }: FieldLabelProps) {
  const ownId = useId();
  const textId = id ?? ownId;
  return (
    <div className="form-label field-label" style={style}>
      {htmlFor
        ? <label htmlFor={htmlFor} id={textId}>{children}</label>
        : <span id={textId}>{children}</span>}
      {info && (
        <FieldNameContext.Provider value={textId}>
          <InfoIcon text={info} />
        </FieldNameContext.Provider>
      )}
    </div>
  );
}
