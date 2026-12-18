import { useState } from 'react';
import { useFeed } from '../store/feedStore';
import { useExperimental } from '../store/experimentalStore';
import {
  FEED_FORMAT_VERSION,
  feedUpdatesKey,
  feedUpdatesSeenStorage,
  pendingFeedUpdates,
  revealFeedField,
} from '../utils/feedFormat';
import './FeedUpdatesBanner.css';

/**
 * Shown under the header when the feed on screen was made by an older MSP and
 * MSP has since learned something the artist can use (src/data/feedUpdates.ts).
 * A new feed, or one another tool made, never shows it. "Got it" hides it for
 * this feed until a newer change ships.
 */
export function FeedUpdatesBanner() {
  const { state } = useFeed();
  const { showBeta } = useExperimental();
  // Bumped on "Got it", so the banner reads the stored dismissal again.
  const [, setDismissals] = useState(0);

  const feed = state.feedType === 'publisher'
    ? state.publisherFeed
    : state.feedType === 'video' ? state.videoFeed : state.album;
  const key = feedUpdatesKey(state.feedType, feed);
  const { action, auto } = pendingFeedUpdates(state.feedType, feed, {
    seenVersion: feedUpdatesSeenStorage.get(key),
    showBeta,
  });
  if (action.length === 0) return null;

  const dismiss = () => {
    feedUpdatesSeenStorage.set(key, FEED_FORMAT_VERSION);
    setDismissals(n => n + 1);
  };

  return (
    <section className="feed-updates-banner" aria-label="What is new for this feed">
      <div className="feed-updates-body">
        <p className="feed-updates-title">
          <strong>✨ New in MSP since this feed was made</strong>
        </p>
        <ul className="feed-updates-list">
          {action.map(update => (
            <li key={update.version} className="feed-updates-item">
              <span className="feed-updates-text">
                <strong>{update.title}</strong> — {update.what}
              </span>
              {update.target && (
                <button
                  type="button"
                  className="btn btn-secondary btn-small feed-updates-show"
                  onClick={() => revealFeedField(update.target!)}
                >
                  {update.actionLabel ?? 'Show me'}
                </button>
              )}
            </li>
          ))}
        </ul>
        {auto.length > 0 && (
          <p className="feed-updates-auto">
            MSP also updates the feed itself the next time you save it: {auto.map(u => u.title).join(', ')}.
          </p>
        )}
      </div>
      <button type="button" className="btn btn-secondary btn-small feed-updates-dismiss" onClick={dismiss}>
        Got it
      </button>
    </section>
  );
}
