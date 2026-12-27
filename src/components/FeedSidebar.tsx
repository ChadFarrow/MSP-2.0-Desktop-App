import { useState, useEffect, useCallback, useId, useRef } from 'react';
import { listFeedsLocal, loadFeedLocal, deleteFeedLocal, formatFeedDate } from '../utils/localFeedStorage';
import type { FeedSummary, OpenedLocalFeed } from '../utils/localFeedStorage';
import { LiveStatus } from './LiveStatus';

interface FeedSidebarProps {
  isOpen: boolean;
  onLoadFeed: (feed: OpenedLocalFeed) => void;
  onEscape?: () => void;
  onDeleteFeed?: (id: string) => void;
  currentFeedId: string | undefined;
  refreshKey?: number;
}

export function FeedSidebar({ isOpen, onLoadFeed, onEscape, onDeleteFeed, currentFeedId, refreshKey }: FeedSidebarProps) {
  const [feeds, setFeeds] = useState<FeedSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deleted, setDeleted] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const metaId = useId();
  // An asked "Confirm?" does not wait in a closed sidebar.
  if (!isOpen && deleteConfirmId) setDeleteConfirmId(null);

  const refreshFeeds = useCallback(async () => {
    try {
      setError(null);
      const list = await listFeedsLocal();
      // Sort by most recently updated first
      list.sort((a, b) => b.updated_at - a.updated_at);
      setFeeds(list);
    } catch (err) {
      setError('Failed to load feeds');
      console.error('FeedSidebar: listFeedsLocal error', err);
    }
  }, []);

  // Load feeds on mount, when sidebar opens, or when refreshKey changes
  useEffect(() => {
    if (isOpen) {
      refreshFeeds();
    }
  }, [isOpen, refreshKey, refreshFeeds]);

  const handleClick = async (feed: FeedSummary) => {
    if (loadingId) return;
    setDeleteConfirmId(null);
    setDeleted(null);
    setError(null);
    setLoadingId(feed.id);
    try {
      onLoadFeed(await loadFeedLocal(feed.id));
    } catch (err) {
      console.error('FeedSidebar: loadFeedLocal error', err);
      alert('Failed to load feed: ' + (err instanceof Error ? err.message : 'Unknown error'));
    } finally {
      setLoadingId(null);
    }
  };

  const handleDelete = async ({ id, title }: FeedSummary) => {
    setDeleted(null);
    setError(null);
    if (deleteConfirmId !== id) {
      setDeleteConfirmId(id);
      return;
    }
    try {
      await deleteFeedLocal(id);
      setFeeds(prev => prev.filter(f => f.id !== id));
      setDeleteConfirmId(null);
      setDeleted(title || 'Untitled');
      // The button that had the focus is gone with its feed.
      headingRef.current?.focus();
      onDeleteFeed?.(id);
    } catch (err) {
      setError('Failed to delete feed');
      console.error('FeedSidebar: deleteFeedLocal error', err);
    }
  };

  return (
    <div className={`feed-sidebar${isOpen ? ' open' : ''}`} onKeyDown={e => { if (e.key === 'Escape') onEscape?.(); }}>
      <div className="feed-sidebar-header">
        <h2 ref={headingRef} tabIndex={-1}>Local Feeds</h2>
      </div>
      <div className="feed-sidebar-list">
        <LiveStatus>
          {error && <div className="feed-sidebar-error">⚠ {error}</div>}
          {deleted && <span className="feed-sidebar-deleted">{deleted} is deleted</span>}
        </LiveStatus>
        {!error && feeds.length === 0 && (
          <div className="feed-sidebar-empty">
            No local feeds yet. Save a feed to see it here.
          </div>
        )}
        {feeds.map((feed, index) => {
          const title = feed.title || 'Untitled';
          const confirming = deleteConfirmId === feed.id;
          return (
            // Two buttons side by side. The first one fills the row (App.css),
            // so a click anywhere but on "delete" opens the feed.
            <div key={feed.id} className={`feed-sidebar-item${feed.id === currentFeedId ? ' active' : ''}`}>
              <div className="feed-sidebar-item-row">
                <button
                  type="button"
                  className="feed-sidebar-open"
                  aria-current={feed.id === currentFeedId ? 'true' : undefined}
                  aria-describedby={`${metaId}-${index}`}
                  onClick={() => handleClick(feed)}
                >
                  <span className="feed-sidebar-item-title">
                    {loadingId === feed.id ? 'Loading...' : title}
                  </span>
                </button>
                <button
                  type="button"
                  className={`feed-sidebar-delete${confirming ? ' confirm' : ''}`}
                  aria-label={confirming ? `Confirm? Delete ${title}` : `Delete ${title}`}
                  aria-describedby={`${metaId}-${index}`}
                  onClick={() => handleDelete(feed)}
                  // A held Enter presses a button again and again: it must not confirm by itself.
                  // Only Enter: a held Tab must go on.
                  onKeyDown={e => { if (e.repeat && e.key === 'Enter') e.preventDefault(); }}
                  title={confirming ? 'Click to confirm delete' : 'Delete feed'}
                >
                  {confirming ? 'Confirm?' : '×'}
                </button>
              </div>
              {/* No feed.id in the id: it is a file name and can have a space. */}
              <div className="feed-sidebar-item-meta" id={`${metaId}-${index}`}>
                <span className={`feed-sidebar-type ${feed.feed_type}`}>
                  {feed.feed_type}
                </span>
                <span className="feed-sidebar-date">
                  {formatFeedDate(feed.updated_at)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
