import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { FieldLabel } from '../FieldLabel';
import './SaveDestinationSelect.css';

export interface SaveDestinationOption<T extends string> {
  value: T;
  label: string;
  blurb: string;
  experimental?: boolean;
}

interface SaveDestinationSelectProps<T extends string> {
  options: SaveDestinationOption<T>[];
  value: T;
  onChange: (value: T) => void;
}

interface MenuPosition { left: number; width: number; top?: number; bottom?: number; maxHeight: number }

const nameOf = (option: SaveDestinationOption<string>) => `${option.label}${option.experimental ? ' 🧪' : ''}`;

/**
 * The "Save Destination" list: a select with a line of description per option,
 * which a native <select> can't show.
 *
 * It is a "select-only combobox" (ARIA Authoring Practices): the focus stays on
 * the button, and aria-activedescendant names the option that the arrows are on.
 * So the list never takes the focus out of the dialog.
 */
export function SaveDestinationSelect<T extends string>({ options, value, onChange }: SaveDestinationSelectProps<T>) {
  const id = useId();
  const [menu, setMenu] = useState<MenuPosition | null>(null);
  // The option that the arrow keys are on. -1 while only the mouse is in use.
  const [active, setActive] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);

  const isOpen = menu !== null;
  const selectedIndex = options.findIndex(option => option.value === value);
  const selected = options[selectedIndex] ?? options[0];

  const close = () => {
    setMenu(null);
    setActive(-1);
  };

  const choose = (option: SaveDestinationOption<T>) => {
    onChange(option.value);
    close();
  };

  // Measure the button so the fixed menu sits beside it, sized to the available
  // viewport space (flipping above when there's more room there).
  const open = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const margin = 8;
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const placeAbove = spaceBelow < 240 && spaceAbove > spaceBelow;
    // Keep the menu compact (it scrolls internally) but never taller than the
    // space available on the chosen side.
    const CAP = 340;
    setMenu(
      placeAbove
        ? { left: rect.left, width: rect.width, bottom: window.innerHeight - rect.top + 4, maxHeight: Math.min(spaceAbove, CAP) }
        : { left: rect.left, width: rect.width, top: rect.bottom + 4, maxHeight: Math.min(spaceBelow, CAP) }
    );
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close();
    };
    // The fixed-positioned menu detaches from the button when the page/modal
    // scrolls, so close it — but ignore the menu's OWN internal scroll (capture
    // phase sees it), otherwise scrolling the option list would close the menu.
    const handleScroll = (e: Event) => {
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) return;
      close();
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [isOpen]);

  // Keep the option that the keys are on in view.
  useEffect(() => {
    if (active >= 0) menuRef.current?.children[active]?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  const handleKeyDown = (e: KeyboardEvent) => {
    const last = options.length - 1;
    const from = active >= 0 ? active : Math.max(selectedIndex, 0);
    const moveTo = (index: number) => {
      if (!isOpen) open();
      setActive(index);
    };

    switch (e.key) {
      case 'Enter':
      case ' ':
        if (isOpen && active >= 0) choose(options[active]);
        else if (isOpen) close();
        else moveTo(from);
        break;
      case 'ArrowDown':
        moveTo(isOpen ? Math.min(from + 1, last) : from);
        break;
      case 'ArrowUp':
        moveTo(isOpen ? Math.max(from - 1, 0) : from);
        break;
      case 'Home':
        moveTo(0);
        break;
      case 'End':
        moveTo(last);
        break;
      case 'Tab':
        // Takes the marked option, as a native select does, and goes on. The one
        // that is chosen already is no change.
        if (isOpen && active >= 0 && active !== selectedIndex) choose(options[active]);
        else if (isOpen) close();
        return;
      case 'Escape':
        if (!isOpen) return;
        // Closes the list, not the dialog around it.
        e.stopPropagation();
        close();
        break;
      default: {
        // A letter goes to the next option that starts with it.
        if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
        const order = options.map((_, i) => (from + 1 + i) % options.length);
        const match = order.find(i => options[i].label.toLowerCase().startsWith(e.key.toLowerCase()));
        if (match === undefined) return;
        moveTo(match);
      }
    }
    e.preventDefault();
  };

  return (
    <div className="form-group" style={{ marginBottom: '16px' }}>
      <FieldLabel id={`${id}-label`}>Save Destination</FieldLabel>
      <div className="save-dest" ref={rootRef}>
        <button
          ref={triggerRef}
          type="button"
          className="save-dest-trigger"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-controls={isOpen ? `${id}-list` : undefined}
          aria-activedescendant={isOpen && active >= 0 ? `${id}-${active}` : undefined}
          aria-labelledby={`${id}-label`}
          onClick={() => (isOpen ? close() : open())}
          onKeyDown={handleKeyDown}
          // Firefox presses a button when Space comes up, whatever keydown did.
          onKeyUp={e => { if (e.key === ' ') e.preventDefault(); }}
          onBlur={e => { if (isOpen && e.relatedTarget) close(); }}
        >
          <span className="save-dest-trigger-text">
            <span className="label">{nameOf(selected)}</span>
            <span className="blurb">{selected.blurb}</span>
          </span>
          <span className="save-dest-caret" aria-hidden="true">▾</span>
        </button>
        {menu && (
          <ul
            ref={menuRef}
            id={`${id}-list`}
            className="save-dest-menu"
            role="listbox"
            aria-labelledby={`${id}-label`}
            style={menu}
            // The focus stays on the button.
            onMouseDown={e => e.preventDefault()}
          >
            {options.map((option, index) => (
              <li
                key={option.value}
                id={`${id}-${index}`}
                role="option"
                aria-selected={option.value === value}
                className={`save-dest-option${option.value === value ? ' selected' : ''}${index === active ? ' save-dest-active' : ''}`}
                onClick={() => choose(option)}
              >
                <span className="save-dest-option-text">
                  <span className="label">{nameOf(option)}</span>
                  <span className="blurb">{option.blurb}</span>
                </span>
                {option.value === value && <span className="save-dest-check" aria-hidden="true">✓</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
