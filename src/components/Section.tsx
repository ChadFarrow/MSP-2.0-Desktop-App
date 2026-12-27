import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import './Section.css';

// `id` lets a feed update entry (src/data/feedUpdates.ts) point its "Show me"
// button at the section; revealFeedField() opens it when it is collapsed.
export function Section({ id, title, icon, children, defaultOpen = true }: {
  id?: string;
  title: string;
  icon: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const contentId = useId();

  return (
    <div className="section" id={id}>
      {/* The whole header takes the mouse. The button is for the keyboard and a
          screen reader: its click bubbles up to the header, so it needs no
          handler of its own. */}
      <div className="section-header" onClick={() => setIsOpen(!isOpen)}>
        <h2>
          <button type="button" className="section-title" aria-expanded={isOpen} aria-controls={contentId}>
            <span className="icon" aria-hidden="true">{icon}</span> {title}
          </button>
        </h2>
        <span className={`section-toggle ${isOpen ? 'expanded' : ''}`} aria-hidden="true">&#9660;</span>
      </div>
      <div id={contentId} className={`section-content ${isOpen ? '' : 'collapsed'}`}>
        {children}
      </div>
    </div>
  );
}
