import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '../../../test/utils';
import { PublishSection } from './PublishSection';
import { createEmptyPublisherFeed, type PublisherFeed } from '../../../types/feed';
import type { LinkBackState } from './useLinkBackStatus';
import { publishPublisherFeed } from '../../../utils/publisherPublish';

vi.mock('../../../store/nostrStore', () => ({
  useNostr: () => ({ state: { isLoggedIn: true, user: null } })
}));
vi.mock('../../../store/feedStore', () => ({ useFeed: () => ({ dispatch: vi.fn() }) }));
vi.mock('../../../store/experimentalStore', () => ({ useExperimental: () => ({ showBeta: false }) }));
vi.mock('../../../utils/publisherPublish', async importOriginal => ({
  ...await importOriginal<typeof import('../../../utils/publisherPublish')>(),
  publishPublisherFeed: vi.fn()
}));

const linkBack: LinkBackState = { statusFor: () => undefined, checkItems: vi.fn(), checkAll: vi.fn(), markLinked: vi.fn(), checkingAll: false };
const item = { feedGuid: 'a', feedUrl: 'https://example.com/a.xml', title: 'Album' };
const section = (feed: PublisherFeed) => <PublishSection publisherFeed={feed} linkBack={linkBack} />;
const hostStep = () => screen.getByText('Host publisher feed').parentElement;

describe('PublishSection', () => {
  it('shows the step that failed, and keeps it when the feed changes after that', async () => {
    vi.mocked(publishPublisherFeed).mockImplementation(async (_feed, options) => {
      options?.onProgress?.({ step: 'hosting', message: 'Creating' });
      return { success: false, error: 'The server is busy' };
    });
    const feed = { ...createEmptyPublisherFeed(), podcastGuid: 'p', title: 'Label', remoteItems: [item] } as PublisherFeed;
    const { rerender } = render(section(feed));
    fireEvent.click(screen.getByRole('button', { name: 'Publish to MSP' }));

    await waitFor(() => expect(hostStep()).toHaveTextContent('Failed'));
    expect(screen.getByText(/The server is busy/).closest('[role=status]')).not.toBeNull();

    fireEvent.click(screen.getByRole('checkbox'));
    rerender(section({ ...feed, remoteItems: [item, { ...item, feedGuid: 'b' }] } as PublisherFeed));
    expect(hostStep()).toHaveTextContent('Failed');
  });
});
