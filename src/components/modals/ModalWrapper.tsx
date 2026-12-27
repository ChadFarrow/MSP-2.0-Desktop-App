import { useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { useDialogFocus, useScrollByKey } from './useDialogFocus';

interface ModalWrapperProps {
  isOpen: boolean;
  onClose: () => void;
  title: string | ReactNode;
  /** A control beside the title. Kept out of the heading, so that it is no part of the dialog's name. */
  titleAction?: ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}

export function ModalWrapper({ isOpen, ...dialog }: ModalWrapperProps) {
  return isOpen ? <Dialog {...dialog} /> : null;
}

// Mounted while the pop-up is open, as useDialogFocus needs.
function Dialog({
  onClose,
  title,
  titleAction,
  footer,
  children,
  className = '',
  style = {}
}: Omit<ModalWrapperProps, 'isOpen'>) {
  const modalRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // Names the dialog for screen readers (aria-labelledby on .modal).
  const titleId = useId();
  useDialogFocus(modalRef, onClose);
  useScrollByKey(contentRef);

  return (
    <div className="modal-overlay" onClick={onClose} style={style}>
      <div
        ref={modalRef}
        className={`modal ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        // Takes the focus when the dialog opens. It is no control, so it shows no ring.
        tabIndex={-1}
        style={{ outline: 'none' }}
        onClick={e => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <h2 id={titleId}>{title}</h2>
            {titleAction}
          </div>
          <button className="btn btn-icon" onClick={onClose} aria-label="Close">&#10005;</button>
        </div>
        {/* The offset keeps the focus ring inside: .modal cuts off what stands out. */}
        <div className="modal-content" ref={contentRef} style={{ outlineOffset: '-2px' }}>
          {children}
        </div>
        {footer && (
          <div className="modal-footer">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
