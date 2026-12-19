import { useEffect, useRef, useState } from 'react';
import { ARTWORK_MAX_PX, ARTWORK_MIN_PX } from '../utils/artworkSize';
import { largerImage, type LargerImage } from '../utils/largerImage';
import type { LinkResult } from '../utils/linkCheck';
import { probeImage } from '../utils/mediaProbe';
import './MediaNotes.css';

interface LargerImageOfferProps {
  url: string | undefined;
  /** "Album Art", for the button's name. */
  label: string;
  onUse: (url: string) => void;
}

/**
 * Under an image URL: a larger copy of a small Bandzoogle picture, to take with
 * one press. It shows only after the larger picture loaded in this browser, and
 * nothing changes until the press.
 */
export function LargerImageOffer({ url, label, onUse }: LargerImageOfferProps) {
  const offer = largerImage(url);
  // Keyed on the address: a result for the last one is never shown for this one.
  return offer ? <Offer key={offer.url} offer={offer} label={label} onUse={onUse} /> : null;
}

// Tracks often share one picture, and collapsing a row unmounts it: load each
// address once. A failure is not kept, so it is tried again the next time.
const loaded = new Map<string, Promise<LinkResult>>();

function loadOnce(url: string): Promise<LinkResult> {
  let result = loaded.get(url);
  if (!result) {
    result = probeImage(url, new AbortController().signal);
    loaded.set(url, result);
    void result.then(({ status }) => {
      if (status !== 'ok') loaded.delete(url);
    });
  }
  return result;
}

function Offer({ offer, label, onUse }: { offer: LargerImage; label: string; onUse: (url: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);

  // Wait until the field is on screen: a large picture per track is a lot to
  // load on a phone for rows nobody scrolls to.
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let gone = false;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void loadOnce(offer.url).then(result => {
        if (gone || result.status !== 'ok' || !result.width || !result.height) return;
        // The address worked, but the host may send it no larger.
        if (Math.max(result.width, result.height) >= ARTWORK_MIN_PX) setSize({ width: result.width, height: result.height });
      });
    });
    observer.observe(element);
    return () => {
      gone = true;
      observer.disconnect();
    };
  }, [offer.url]);

  return (
    <div ref={ref} className="larger-image">
      <div className={size ? 'media-note' : undefined}>
        {/* Always there, so a screen reader announces the text when it arrives. */}
        <span role="status">
          {size && `This picture is small (${offer.from} px). Apps want ${ARTWORK_MIN_PX}–${ARTWORK_MAX_PX} px. Bandzoogle can send it at ${size.width}×${size.height}.`}
        </span>
        {size && (
          <span className="media-note-actions">
            <button type="button" className="btn btn-secondary btn-small" aria-label={`Use the larger picture for ${label}`} onClick={() => onUse(offer.url)}>
              Use the larger picture
            </button>
            <a className="media-note-link" href={offer.url} target="_blank" rel="noopener noreferrer" aria-label={`See the larger picture for ${label} in a new tab`}>
              See it first
            </a>
          </span>
        )}
      </div>
    </div>
  );
}
