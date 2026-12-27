import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '../../../test/utils';
import { CatalogFeedsSection } from './CatalogFeedsSection';
import { createEmptyPublisherFeed, type PublisherFeed } from '../../../types/feed';
import type { LinkBackState } from './useLinkBackStatus';
import { apiFetch } from '../../../utils/api';
import { ExperimentalProvider } from '../../../store/experimentalStore';

vi.mock('../../../store/nostrStore', () => ({
  useNostr: () => ({ state: { isLoggedIn: false, user: null } })
}));
vi.mock('../../../utils/api', async importOriginal => ({
  ...await importOriginal<typeof import('../../../utils/api')>(),
  apiFetch: vi.fn()
}));

const NOTHING = /No feeds found in the Podcast Index/;
const OTHER = { id: 8, title: 'Other album', podcastGuid: 'o', url: 'https://example.com/o.xml', image: '' };
const FOUND = { id: 7, title: 'Found album', podcastGuid: 'g', url: 'https://example.com/a.xml', image: '' };

async function search(feeds: unknown[]) {
  vi.mocked(apiFetch).mockImplementation(async () => new Response(JSON.stringify({ feeds })));
  const linkBack: LinkBackState = { statusFor: () => undefined, checkItems: vi.fn(), checkAll: vi.fn(), markLinked: vi.fn(), checkingAll: false };
  const section = (feed: PublisherFeed) => (
    <ExperimentalProvider>
      <CatalogFeedsSection publisherFeed={feed} dispatch={dispatch} linkBack={linkBack} />
    </ExperimentalProvider>
  );
  // As the store does it: an added item is in the feed at the next render.
  const dispatch = vi.fn(action => {
    if (action.type === 'ADD_REMOTE_ITEM') view.rerender(section({ ...createEmptyPublisherFeed(), remoteItems: [action.payload] }));
  });
  const view = render(section(createEmptyPublisherFeed()));
  fireEvent.change(screen.getByPlaceholderText(/^Search by name/), { target: { value: 'x' } });
  fireEvent.click(screen.getByRole('button', { name: /Search Directory/ }));
  return { dispatch, empty: () => view.rerender(section(createEmptyPublisherFeed())) };
}

// The line is spoken, so it must come only when the search itself found nothing.
describe('CatalogFeedsSection search result', () => {
  beforeEach(() => vi.clearAllMocks());

  it('says so when the search finds nothing', async () => {
    await search([]);
    expect((await screen.findByText(NOTHING)).closest('[role=status]')).not.toBeNull();
  });

  it('stays silent when the only result is added', async () => {
    const { dispatch, empty } = await search([FOUND]);
    fireEvent.click(await screen.findByRole('button', { name: /^Add/ }));
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'ADD_REMOTE_ITEM' }));
    expect(screen.queryByText(NOTHING)).toBeNull();
    expect(screen.getByText(/Found album is added/).closest('[role=status]')).not.toBeNull();
    // A press by key: the button is gone with the list.
    expect(screen.getByLabelText('Search Podcast Index')).toHaveFocus();
    expect(screen.getByLabelText('Feed URL to submit')).toBeInTheDocument();
    empty();
    expect(screen.queryByText(/is added/)).toBeNull();
  });

  it('gives the focus to the next result after an Add by key', async () => {
    await search([FOUND, OTHER]);
    const [first, second] = await screen.findAllByRole('button', { name: /^Add (Found|Other) album$/ });
    // A held Enter must not go on to the next feed.
    expect(fireEvent.keyDown(first, { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(second, { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(second, { key: 'Tab', repeat: true })).toBe(true);
    fireEvent.click(first);
    expect(second).toHaveFocus();
    expect(second.parentElement).toHaveTextContent('Other album');
  });

  it('searches once when Enter is held', async () => {
    await search([FOUND]);
    await screen.findByRole('button', { name: 'Add Found album' });
    const field = screen.getByLabelText('Search Podcast Index');
    fireEvent.keyDown(field, { key: 'Enter', repeat: true });
    expect(apiFetch).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(apiFetch).toHaveBeenCalledTimes(2);
    await screen.findByRole('button', { name: 'Add Found album' });
  });

  it('stays silent when the results are closed', async () => {
    await search([FOUND]);
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Found album')).toBeNull();
    expect(screen.queryByText(NOTHING)).toBeNull();
  });
});
