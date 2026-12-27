import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

const FOCUSABLE =
  'button, [href], input, select, textarea, audio[controls], video[controls], [tabindex]:not([tabindex="-1"])';

/** What Tab can reach inside `root`, in order. */
function focusableIn(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(el =>
    !el.matches(':disabled') && (el.checkVisibility?.({ visibilityProperty: true }) ?? true)
  );
}

/**
 * Lets the arrow keys scroll `boxRef` when its text is longer than the box and no
 * control in it can take the focus. Chrome and Firefox make such a box a Tab stop
 * by themselves; Safari and the web view of the desktop app do not.
 */
export function useScrollByKey(boxRef: RefObject<HTMLElement | null>) {
  // On each render, because the content can change with it.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const update = () => {
      if (box.scrollHeight > box.clientHeight && focusableIn(box).length === 0) box.tabIndex = 0;
      else box.removeAttribute('tabindex');
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  });
}

/** The dialog in front: the last one in the page, because each one covers those before it. */
function isInFront(dialog: HTMLElement): boolean {
  const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
  return dialogs[dialogs.length - 1] === dialog;
}

/**
 * Where Tab must go so that it stays in the dialog, or null when the browser's
 * own next stop is in it. `stops` are the controls of the dialog, in order.
 */
export function nextInTrap<T>(
  stops: T[],
  active: T,
  { shift, onDialog, outside }: { shift: boolean; onDialog: boolean; outside: boolean }
): T | null {
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (shift) return outside || onDialog || active === first ? last : null;
  return outside || active === last ? first : null;
}

/**
 * The keyboard behavior of a pop-up, for a component that is mounted while the
 * pop-up is open. The pop-up takes the focus, Tab stays inside it, and Escape
 * closes it. When it closes, the focus goes back to the control that opened it.
 * With two pop-ups open, only the one in front answers the keys.
 *
 * `dialogRef` is the element with role="dialog", aria-modal="true" and tabIndex={-1}.
 */
export function useDialogFocus(dialogRef: RefObject<HTMLElement | null>, onClose: () => void) {
  // A field with autoFocus takes the focus before any effect runs, so the opener
  // is also read here, in the first render.
  const [focusedBefore] = useState(() => document.activeElement);

  // Callers pass a new onClose on each render: call the latest one, keep the listener.
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => { onCloseRef.current = onClose; });

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    // Read again now: when one pop-up opens another and closes, it has just given
    // the focus back to the control that opened the first one.
    const autoFocused = dialog.contains(document.activeElement);
    const opener = autoFocused ? focusedBefore : document.activeElement;
    if (!autoFocused) dialog.focus();

    return () => {
      const active = document.activeElement;
      const focusIsLost = !active || active === document.body || dialog.contains(active);
      if (focusIsLost && opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [dialogRef, focusedBefore]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const dialog = dialogRef.current;
      if (!dialog || !isInFront(dialog)) return;

      if (e.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;

      const focusable = focusableIn(dialog);
      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }
      const active = document.activeElement as HTMLElement;
      const next = nextInTrap(focusable, active, {
        shift: e.shiftKey,
        onDialog: active === dialog,
        outside: !dialog.contains(active)
      });
      if (!next) return;
      e.preventDefault();
      next.focus();
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [dialogRef]);
}
