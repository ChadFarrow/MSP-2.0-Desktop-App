import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '../../test/utils';
import { SaveModal } from './SaveModal';
import { generateTestAlbum } from '../../utils/testData';
import { getHostedFeedInfo, saveHostedFeedInfo } from '../../utils/hostedFeed';

vi.mock('../../store/nostrStore', () => ({
  useNostr: () => ({ state: { isLoggedIn: false, user: null } })
}));
vi.mock('../../utils/hostedFeed', async importOriginal => ({
  ...await importOriginal<typeof import('../../utils/hostedFeed')>(),
  getHostedFeedInfo: vi.fn(),
  saveHostedFeedInfo: vi.fn()
}));

const GUID = '9b2c1f4e-1111-4222-8333-444455556666';
const onClose = vi.fn();
const onImport = vi.fn();
const writeText = vi.fn();
let answer: () => void;

const open = () => render(
  <SaveModal onClose={onClose} onImport={onImport} album={{ ...generateTestAlbum(), podcastGuid: GUID }} isDirty={false} isLoggedIn={false} />
);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
function pick(destination: RegExp) {
  fireEvent.click(screen.getByRole('combobox', { name: /Save Destination/ }));
  fireEvent.click(screen.getByRole('option', { name: destination }));
}
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const answerNow = async () => { answer(); await pass(50); };

beforeEach(() => {
  vi.useFakeTimers();
  for (const mock of [onClose, onImport, writeText]) mock.mockReset();
  writeText.mockResolvedValue(undefined);
  vi.mocked(getHostedFeedInfo).mockReset().mockReturnValue(null);
  vi.mocked(saveHostedFeedInfo).mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => {
    answer = () => resolve(new Response('{}'));
  })));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('a copy', () => {
  it('that fails says so and leaves the dialog open', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    open();
    pick(/Copy to Clipboard/);
    press('Copy to Clipboard');
    await pass(2000);
    expect(screen.getByText(/Failed to copy/)).toBeInTheDocument();
    expect(screen.queryByText(/Copied to clipboard/)).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('that works says so and closes the dialog', async () => {
    open();
    pick(/Copy to Clipboard/);
    press('Copy to Clipboard');
    await pass(100);
    expect(screen.getByText(/Copied to clipboard/)).toBeInTheDocument();
    await pass(2000);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('of a new edit token never says "copied" when it failed', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'));
    open();
    pick(/Host on MSP/);
    press('Copy Token');
    await pass(50);
    expect(screen.getByText(/Failed to copy/)).toBeInTheDocument();
    expect(screen.queryByText(/Token copied/)).not.toBeInTheDocument();
    press('Copy Token');
    await pass(50);
    expect(screen.getByText(/Token copied to clipboard/)).toBeInTheDocument();
  });

  it('of the feed address never says "copied" when it failed', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    vi.mocked(getHostedFeedInfo).mockReturnValue({ feedId: GUID, editToken: 't', createdAt: 1, lastUpdated: 1 });
    open();
    pick(/Host on MSP/);
    press('Copy URL');
    await pass(50);
    expect(screen.getByText(/Failed to copy/)).toBeInTheDocument();
    expect(screen.queryByText(/URL copied/)).not.toBeInTheDocument();
  });
});

function restore(action: string) {
  const dialog = open();
  pick(/Host on MSP/);
  press(/Restore existing feed/);
  fireEvent.change(screen.getByLabelText('Feed ID'), { target: { value: GUID } });
  fireEvent.change(screen.getByLabelText('Edit Token'), { target: { value: 't' } });
  press(action);
  return dialog;
}
const cancelRestore = () => fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' }).find(b => !b.closest('.modal-footer'))!);

describe('a slow Import & Link', () => {
  it('opens the feed when the person waits, also with the help open', async () => {
    restore('Import & Link');
    press('Show save type descriptions');
    await answerNow();
    expect(onImport).toHaveBeenCalledTimes(1);
  });

  it.each<[string, (dialog: ReturnType<typeof open>) => void]>([
    ['closed the dialog', dialog => dialog.unmount()],
    ['canceled', cancelRestore],
    ['typed another Feed ID', () => fireEvent.change(screen.getByLabelText('Feed ID'), { target: { value: 'x' } })],
    ['chose another destination', () => pick(/Download/)]
  ])('leaves the editor alone after the person %s', async (_name, goOn) => {
    goOn(restore('Import & Link'));
    await answerNow();
    expect(onImport).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

it('offers Import & Link again at once after another Feed ID is typed', () => {
  restore('Import & Link');
  expect(screen.getByRole('button', { name: 'Import & Link' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Feed ID'), { target: { value: 'x' } });
  expect(screen.getByRole('button', { name: 'Import & Link' })).toBeEnabled();
});

describe('a slow Link Credentials', () => {
  it('links the feed when the person waits', async () => {
    restore('Link Credentials');
    await answerNow();
    expect(saveHostedFeedInfo).toHaveBeenCalledTimes(1);
  });

  it.each<[string, (dialog: ReturnType<typeof open>) => void]>([
    ['closed the dialog', dialog => dialog.unmount()],
    ['canceled', cancelRestore]
  ])('links nothing after the person %s', async (_name, goOn) => {
    goOn(restore('Link Credentials'));
    await answerNow();
    expect(saveHostedFeedInfo).not.toHaveBeenCalled();
  });
});

describe('the close after a save', () => {
  it.each<[string, () => void]>([
    ['chose another destination', () => pick(/Host on MSP/)],
    ['opened the help', () => press('Show save type descriptions')]
  ])('does not come after the person %s', async (_name, goOn) => {
    open();
    pick(/Download/);
    press('Download');
    await pass(100);
    expect(screen.getByText(/Download started/)).toBeInTheDocument();
    goOn();
    await pass(3000);
    expect(onClose).not.toHaveBeenCalled();
  });
});
