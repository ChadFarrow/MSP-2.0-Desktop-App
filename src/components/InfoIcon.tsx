import { useState, useRef, useContext, useEffect, useId, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { FieldNameContext } from './fieldName';
import './InfoIcon.css';
import './LiveStatus.css';

interface InfoIconProps {
  text: string;
}

const MOBILE_QUERY = '(max-width: 768px)';

export function InfoIcon({ text }: InfoIconProps) {
  const [show, setShow] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [side, setSide] = useState<'left' | 'right'>('right');
  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches
  );
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const id = useId();
  const fieldNameId = useContext(FieldNameContext);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia(MOBILE_QUERY);
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  // Auto-detect tooltip side when shown. useLayoutEffect rather than useEffect so
  // the flip happens before paint — with useEffect a right-edge tooltip renders on
  // the wrong side for one frame.
  useLayoutEffect(() => {
    if (!show || !wrapperRef.current) return;
    const rect = wrapperRef.current.getBoundingClientRect();
    // A post-layout measurement: which side the tooltip fits on depends on where
    // the icon actually landed, which is unknowable until after layout. There is
    // no render-time value to derive this from.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSide(rect.right + 300 > window.innerWidth ? 'left' : 'right');
  }, [show]);

  // Close when clicking outside
  useEffect(() => {
    if (!pinned) return;

    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (wrapperRef.current && wrapperRef.current.contains(target)) return;
      // Also ignore clicks on the portaled tooltip itself — it handles its own close.
      const tooltipEl = document.querySelector('.info-tooltip');
      if (tooltipEl && tooltipEl.contains(target)) return;
      setPinned(false);
      setShow(false);
    };

    // Small delay to avoid the same click that opened it
    const timer = setTimeout(() => {
      document.addEventListener('click', handleClickOutside);
      document.addEventListener('touchend', handleClickOutside);
    }, 100);

    return () => {
      clearTimeout(timer);
      document.removeEventListener('click', handleClickOutside);
      document.removeEventListener('touchend', handleClickOutside);
    };
  }, [pinned]);

  // Escape closes the text, wherever the focus is. In the capture phase and with
  // the event stopped there, so that the same press does not close the dialog
  // that the icon stands in.
  useEffect(() => {
    if (!show) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setPinned(false);
      setShow(false);
    };
    document.addEventListener('keydown', handleEscape, true);
    return () => document.removeEventListener('keydown', handleEscape, true);
  }, [show]);

  const handleClick = (e: React.MouseEvent | React.TouchEvent) => {
    e.stopPropagation();
    e.preventDefault();

    if (pinned) {
      // Close if already pinned
      setPinned(false);
      setShow(false);
    } else {
      // Pin it open
      setPinned(true);
      setShow(true);
    }
  };

  // Not on mobile: there the box can come up under the pointer, which then leaves
  // the icon, so the box would close, open and close again.
  const handleMouseEnter = () => {
    if (!pinned && !isMobile) {
      setShow(true);
    }
  };

  const handleMouseLeave = () => {
    if (!pinned) {
      setShow(false);
    }
  };

  // Tab to the next control closes the text, or it would cover that control. A
  // press of the mouse on no control (the text itself) has no relatedTarget.
  const handleBlur = (e: React.FocusEvent) => {
    if (!pinned || !e.relatedTarget) return;
    setPinned(false);
    setShow(false);
  };

  const handleClose = (e: React.MouseEvent | React.TouchEvent) => {
    e.stopPropagation();
    setPinned(false);
    setShow(false);
  };

  const tooltip = show ? (
    <div
      className={`info-tooltip${side === 'left' ? ' info-tooltip-left' : ''}`}
      onClick={handleClose}
      onTouchEnd={handleClose}
    >
      {text}
      <span className="info-tooltip-close" aria-hidden="true">tap to close</span>
    </div>
  ) : null;

  return (
    <span className="info-icon-wrapper" ref={wrapperRef}>
      <button
        type="button"
        id={id}
        className={`info-icon${pinned ? ' info-icon-active' : ''}`}
        aria-label="Info:"
        aria-labelledby={fieldNameId ? `${id} ${fieldNameId}` : undefined}
        aria-expanded={show}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onClick={handleClick}
        onTouchEnd={handleClick}
        onBlur={handleBlur}
      >
        i
      </button>
      {/* On mobile the tooltip uses position: fixed to pin to the viewport.
          Ancestors that establish a containing block (e.g. .section's
          backdrop-filter) would otherwise trap it, so portal it to <body>.
          The status region is there before the text is, so a screen reader
          speaks the text when it comes: on mobile from a copy that is not
          shown, because the portaled box comes together with its text. */}
      <span role="status">
        {isMobile ? show && <span className="spoken-only">{text}</span> : tooltip}
      </span>
      {isMobile && tooltip && createPortal(<div aria-hidden="true">{tooltip}</div>, document.body)}
    </span>
  );
}
