import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '../../../test/utils';
import { CatalogFeedsSection } from './CatalogFeedsSection';
import { createEmptyPublisherFeed } from '../../../types/feed';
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
const FOUND = { id: 7, title: 'Found album', podcastGuid: 'g', url: 'https://example.com/a.xml', image: '' };

async function search(feeds: unknown[]) {
  vi.mocked(apiFetch).mockResolvedValue(new Response(JSON.stringify({ feeds })));
  const dispatch = vi.fn();
  const linkBack: LinkBackState = { statusFor: () => undefined, checkItems: vi.fn(), checkAll: vi.fn(), markLinked: vi.fn(), checkingAll: false };
  render(
    <ExperimentalProvider>
      <CatalogFeedsSection publisherFeed={createEmptyPublisherFeed()} dispatch={dispatch} linkBack={linkBack} />
    </ExperimentalProvider>
  );
  fireEvent.change(screen.getByPlaceholderText(/^Search by name/), { target: { value: 'x' } });
  fireEvent.click(screen.getByRole('button', { name: /Search Directory/ }));
  return dispatch;
}

// The line is spoken, so it must come only when the search itself found nothing.
describe('CatalogFeedsSection search result', () => {
  beforeEach(() => vi.clearAllMocks());

  it('says so when the search finds nothing', async () => {
    await search([]);
    expect((await screen.findByText(NOTHING)).closest('[role=status]')).not.toBeNull();
  });

  it('stays silent when the only result is added', async () => {
    const dispatch = await search([FOUND]);
    fireEvent.click(await screen.findByRole('button', { name: /^Add/ }));
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'ADD_REMOTE_ITEM' }));
    expect(screen.queryByText(NOTHING)).toBeNull();
    expect(screen.getByText(/Found album is added/).closest('[role=status]')).not.toBeNull();
    // A press by key: the button is gone with the list.
    expect(screen.getByLabelText('Search Podcast Index')).toHaveFocus();
    expect(screen.getByLabelText('Feed URL to submit')).toBeInTheDocument();
  });

  it('stays silent when the results are closed', async () => {
    await search([FOUND]);
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Found album')).toBeNull();
    expect(screen.queryByText(NOTHING)).toBeNull();
  });
});
