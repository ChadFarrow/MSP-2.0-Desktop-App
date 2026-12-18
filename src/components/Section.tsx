import { useState } from 'react';
import type { ReactNode } from 'react';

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

  return (
    <div className="section" id={id}>
      <div className="section-header" onClick={() => setIsOpen(!isOpen)}>
        <h2><span className="icon">{icon}</span> {title}</h2>
        <span className={`section-toggle ${isOpen ? 'expanded' : ''}`}>&#9660;</span>
      </div>
      <div className={`section-content ${isOpen ? '' : 'collapsed'}`}>
        {children}
      </div>
    </div>
  );
}
