import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '../test/utils';
import { FeedSidebar } from './FeedSidebar';
import { deleteFeedLocal, listFeedsLocal, loadFeedLocal } from '../utils/localFeedStorage';

vi.mock('../utils/localFeedStorage', () => ({
  listFeedsLocal: vi.fn(),
  loadFeedLocal: vi.fn(),
  deleteFeedLocal: vi.fn(),
  formatFeedDate: () => 'today',
}));

const feed = (id: string, title: string) => ({ id, title, feed_type: 'album', updated_at: 1 });

let view: ReturnType<typeof render>;

async function open() {
  vi.mocked(listFeedsLocal).mockResolvedValue([feed('a', 'First'), feed('b', 'Second'), feed('My Feed-01', 'Third')] as never);
  vi.mocked(loadFeedLocal).mockResolvedValue({ id: 'a' } as never);
  vi.mocked(deleteFeedLocal).mockResolvedValue(undefined as never);
  const onLoadFeed = vi.fn();
  view = render(<FeedSidebar isOpen onLoadFeed={onLoadFeed} currentFeedId="b" />);
  await screen.findByRole('button', { name: 'First' });
  return onLoadFeed;
}

describe('FeedSidebar', () => {
  it('has the delete button beside the button that opens the feed, not in it', async () => {
    await open();
    const load = screen.getByRole('button', { name: 'First' });
    const remove = screen.getByRole('button', { name: 'Delete First' });
    expect(load.contains(remove)).toBe(false);
    // Nothing around the delete button listens for its keys or its click.
    expect(remove.closest('[role="button"], [tabindex]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Second' })).toHaveAttribute('aria-current', 'true');
    expect(load).not.toHaveAttribute('aria-current');
  });

  it('deletes with two presses and never opens the feed', async () => {
    const onLoadFeed = await open();
    const remove = screen.getByRole('button', { name: 'Delete First' });
    fireEvent.keyDown(remove, { key: 'Enter' });
    fireEvent.click(remove);
    expect(deleteFeedLocal).not.toHaveBeenCalled();

    const confirm = screen.getByRole('button', { name: 'Confirm? Delete First' });
    expect(confirm).toBe(remove);
    fireEvent.keyDown(confirm, { key: 'Enter' });
    fireEvent.click(confirm);
    await waitFor(() => expect(deleteFeedLocal).toHaveBeenCalledWith('a'));

    expect(await screen.findByText('First is deleted')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'First' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Local Feeds' })).toHaveFocus();
    expect(loadFeedLocal).not.toHaveBeenCalled();
    expect(onLoadFeed).not.toHaveBeenCalled();
  });

  it('takes the error of a failed delete away when the next try works', async () => {
    await open();
    vi.mocked(deleteFeedLocal).mockRejectedValueOnce(new Error('busy'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete First' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm? Delete First' }));
    expect(await screen.findByText(/Failed to delete feed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm? Delete First' }));
    expect(await screen.findByText('First is deleted')).toBeInTheDocument();
    expect(screen.queryByText(/Failed to delete feed/)).not.toBeInTheDocument();
  });

  it('says the type and the date of each feed, also when the file name has a space', async () => {
    await open();
    for (const name of ['First', 'Delete First', 'Third', 'Delete Third']) {
      expect(screen.getByRole('button', { name })).toHaveAccessibleDescription(/album.*today/);
    }
  });

  it('forgets an asked "Confirm?" when it closes', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Delete First' }));
    const sidebar = (isOpen: boolean) => <FeedSidebar isOpen={isOpen} onLoadFeed={vi.fn()} currentFeedId="b" />;
    view.rerender(sidebar(false));
    view.rerender(sidebar(true));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete First' }));
    expect(deleteFeedLocal).not.toHaveBeenCalled();
  });

  it('does not confirm by a held key', async () => {
    await open();
    const remove = screen.getByRole('button', { name: 'Delete First' });
    expect(fireEvent.keyDown(remove, { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(remove, { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(remove, { key: 'Tab', repeat: true })).toBe(true);
  });

  it('opens a feed with its own button', async () => {
    const onLoadFeed = await open();
    fireEvent.click(screen.getByRole('button', { name: 'First' }));
    await waitFor(() => expect(onLoadFeed).toHaveBeenCalledWith({ id: 'a' }));
  });

  it('says when a delete failed', async () => {
    await open();
    vi.mocked(deleteFeedLocal).mockRejectedValue(new Error('no'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'Delete First' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm? Delete First' }));
    expect(await screen.findByText(/Failed to delete feed/)).toBeInTheDocument();
  });
});
