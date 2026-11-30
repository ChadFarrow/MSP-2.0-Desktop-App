import { useEffect, useState } from 'react';
import { ModalWrapper } from './ModalWrapper';
import { welcomeStorage } from '../../utils/storage';
import { TUTORIAL_VIDEO_URL } from '../../data/tutorial';
import './WelcomeModal.css';

/**
 * A short explainer and the tutorial video link, shown on a visitor's first visit
 * to the editor and never again in that browser.
 *
 * The flag is written as soon as the modal shows, not when it closes, so a visitor
 * who leaves without closing it does not get it on the next visit either. It is
 * read in the state initializer (not an effect), so a returning visitor never sees
 * it flash. App renders this only in the editor, not on /admin, /charts or
 * /auth/verify.
 */
export function WelcomeModal() {
  const [isOpen, setIsOpen] = useState(() => !welcomeStorage.hasSeen());

  useEffect(() => {
    if (isOpen) welcomeStorage.markSeen();
  }, [isOpen]);

  const close = () => setIsOpen(false);

  return (
    <ModalWrapper
      isOpen={isOpen}
      onClose={close}
      title="Welcome to MSP 2.0"
      className="welcome-modal"
      footer={
        <div style={{ display: 'flex', gap: '12px', width: '100%' }}>
          <a
            className="btn btn-primary"
            href={TUTORIAL_VIDEO_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            ▶ Watch the tutorial
          </a>
          <div style={{ flex: 1 }} />
          {/* It opens by itself on load: put keyboard and screen-reader focus in
              the dialog, on the button that dismisses it, not on the page behind. */}
          <button className="btn btn-secondary" onClick={close} autoFocus>
            Get started
          </button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', lineHeight: 1.5 }}>
        <p style={{ margin: 0 }}>
          Music Side Project Studio is a free form that builds an RSS feed for your
          music. Fill in your album and its tracks, and MSP writes the feed that
          Podcasting 2.0 apps play.
        </p>
        <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
          When you are done, download the feed and host it yourself.
        </p>
        <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
          New here? Watch the MSP 2.0 tutorial video by Oystein. It opens on Patreon in
          a new tab, and it stays in the ☰ menu for later.
        </p>
      </div>
    </ModalWrapper>
  );
}
