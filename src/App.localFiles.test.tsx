import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, mockViewport, act } from './test/utils';
import App from './App';
import { generateRssFeed, generatePublisherRssFeed, downloadXml } from './utils/xmlGenerator';
import { generateTestAlbum } from './utils/testData';
import { createEmptyPublisherFeed } from './types/feed';

// The whole path in the app: import, edit, Save to Computer, the sidebar, Download.
// The feeds folder is a fake that does the least of what main.rs does; how the real
// one picks a name is in src-tauri/src/local_feed_tests.rs.
const { folder, invoke, fail } = vi.hoisted(() => {
  // Read when the modules load, for the labels of the Save modal.
  Object.assign(window, { __TAURI__: {} });
  const folder = new Map<string, string>();
  const fail = { save: false };
  const guidOf = (xml: string) => /<podcast:guid>([^<]*)/.exec(xml)?.[1] ?? null;
  const feed = (id: string) => {
    const xml = folder.get(id)!;
    return {
      id, xml, title: /<title>([^<]*)/.exec(xml)?.[1] ?? id, guid: guidOf(xml), file_name: `${id}.xml`,
      feed_type: /medium>(publisher|video)</.exec(xml)?.[1] ?? 'album', created_at: 1, updated_at: 1
    };
  };
  type SaveArgs = { current: { id: string; guid: string | null } | null; fileName: string | null; title: string; xml: string };
  const invoke = async (command: string, args?: unknown) => {
    switch (command) {
      case 'save_feed_local': {
        if (fail.save) throw 'No space left on device (os error 28)';
        const { current, fileName, title, xml } = args as SaveArgs;
        const own = current && folder.has(current.id) && guidOf(folder.get(current.id)!) === current.guid;
        const imported = fileName?.replace(/\.(xml|rss)$/i, '');
        let id = own ? current.id : imported && !folder.has(imported) ? imported : title.toLowerCase().replace(/ /g, '_') || 'untitled';
        while (!own && folder.has(id)) id += '_2';
        folder.set(id, xml);
        return feed(id);
      }
      case 'load_feed_local': return feed((args as { id: string }).id);
      case 'list_feeds_local': return [...folder.keys()].map(feed);
      case 'delete_feed_local': return void folder.delete((args as { id: string }).id);
      case 'check_stored_key': case 'list_stored_keys': return { keys: [] };
      default: return null;
    }
  };
  return { folder, invoke, fail };
});
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('./utils/updater', async original => ({
  ...await original<typeof import('./utils/updater')>(),
  checkForUpdate: async () => null,
  getAppVersion: async () => '0.0.0'
}));
vi.mock('./utils/xmlGenerator', async original => ({
  ...await original<typeof import('./utils/xmlGenerator')>(),
  downloadXml: vi.fn()
}));

const albumXml = (title: string, guid: string) =>
  generateRssFeed({ ...generateTestAlbum(), title, podcastGuid: guid });
const publisherXml = (title: string, guid: string) =>
  generatePublisherRssFeed({ ...createEmptyPublisherFeed(), title, author: 'Label', description: 'd', podcastGuid: guid });

beforeEach(() => {
  folder.clear();
  fail.save = false;
  const stored = new Map<string, string>();
  vi.mocked(localStorage.getItem).mockImplementation(key => stored.get(key) ?? null);
  vi.mocked(localStorage.setItem).mockImplementation((key, value) => void stored.set(key, value));
  vi.stubGlobal('confirm', () => true);
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 404 }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const toolbar = (name: string) => fireEvent.click(screen.getByTitle(name));
const titleField = () => screen.getByPlaceholderText(/Enter album title/i) as HTMLInputElement;

async function importFile(name: string, xml: string) {
  toolbar('Import');
  const dialog = await screen.findByRole('dialog');
  const input = dialog.querySelector('input[type=file]')!;
  fireEvent.change(input, { target: { files: [new File([xml], name)] } });
  await within(dialog).findByText(name);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Import Feed' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}

async function saveTo(destination: RegExp, done: string | RegExp) {
  toolbar('Save');
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('combobox', { name: /Save Destination/ }));
  fireEvent.click(screen.getByRole('option', { name: destination }));
  fireEvent.click(within(dialog).getByRole('button', { name: /^(Save|Download)$/ }));
  await within(dialog).findByText(done);
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}
const saveToComputer = () => saveTo(/Computer/, 'Saved to computer');
async function downloadName() {
  await saveTo(/Download/, 'Download started');
  return vi.mocked(downloadXml).mock.lastCall![1];
}

async function openFromSidebar(title: string) {
  if (!screen.queryByRole('button', { name: 'Close sidebar' })) {
    fireEvent.click(screen.getByRole('button', { name: 'Open sidebar' }));
  }
  fireEvent.click(await screen.findByText(title, { selector: '.feed-sidebar-item-title' }));
}

async function newAlbum() {
  toolbar('New Album');
  fireEvent.click(await screen.findByRole('button', { name: 'Create' }));
  await waitFor(() => expect(titleField().value).toBe(''));
}

describe('the file name of a feed in the desktop app', () => {
  it('leaves a Save dialog open that was opened right after a save', async () => {
    render(<App />);
    await importFile('one.xml', albumXml('One', '11111111-2222-4333-8444-555555555551'));
    await saveToComputer();
    toolbar('Save');
    await screen.findByRole('dialog');
    await act(() => new Promise(done => setTimeout(done, 1600)));
    expect(screen.queryByRole('dialog')).toBeInTheDocument();
  });

  it('stays through a new title, a save, a reopen and a download', async () => {
    render(<App />);
    await importFile('My Feed.xml', albumXml('One', 'a'));
    fireEvent.change(titleField(), { target: { value: 'New Title' } });
    expect(await downloadName()).toBe('My Feed.xml');
    await saveToComputer();
    fireEvent.change(titleField(), { target: { value: 'Newer Title' } });
    await saveToComputer();
    expect([...folder.keys()]).toEqual(['My Feed']);

    await newAlbum();
    expect(await downloadName()).toBe('feed.xml');
    await openFromSidebar('Newer Title');
    await waitFor(() => expect(titleField().value).toBe('Newer Title'));
    expect(await downloadName()).toBe('My Feed.xml');
  });

  it('is the name on the server, also when the local file had to take another', async () => {
    folder.set('feed', albumXml('First', 'f'));
    render(<App />);
    await importFile('feed.rss', albumXml('Second', 's'));
    await saveToComputer();
    expect([...folder.keys()]).toEqual(['feed', 'second']);
    await openFromSidebar('First');
    await waitFor(() => expect(titleField().value).toBe('First'));
    expect(await downloadName()).toBe('feed.xml');
    await openFromSidebar('Second');
    await waitFor(() => expect(titleField().value).toBe('Second'));
    expect(await downloadName()).toBe('feed.rss');
  });

  it('is the first one for a feed made in the app too', async () => {
    render(<App />);
    fireEvent.change(titleField(), { target: { value: 'First Title' } });
    await saveToComputer();
    fireEvent.change(titleField(), { target: { value: 'Second Title' } });
    expect(await downloadName()).toBe('first_title.xml');
  });

  it('is not fixed while the feed has no title', async () => {
    render(<App />);
    await saveToComputer();
    fireEvent.change(titleField(), { target: { value: 'A Title' } });
    expect(await downloadName()).toBe('a_title.xml');
    await saveToComputer();
    expect([...folder.keys()]).toEqual(['untitled']);
    await openFromSidebar('A Title');
    expect(await downloadName()).toBe('a_title.xml');
  });

  it('stays after the app starts again with the stored draft', async () => {
    const first = render(<App />);
    await importFile('one.xml', albumXml('One', 'a'));
    await saveToComputer();
    window.dispatchEvent(new Event('pagehide'));
    first.unmount();

    vi.resetModules();
    const { default: FreshApp } = await import('./App');
    render(<FreshApp />);
    expect(titleField().value).toBe('One');
    fireEvent.change(titleField(), { target: { value: 'Two' } });
    await saveToComputer();
    expect([...folder.keys()]).toEqual(['one']);
    expect(folder.get('one')).toContain('<title>Two</title>');
  });
});

describe('a save never takes the file of another feed', () => {
  const one = albumXml('One', 'a');

  it('after New', async () => {
    folder.set('one', one);
    render(<App />);
    await openFromSidebar('One');
    await waitFor(() => expect(titleField().value).toBe('One'));
    await newAlbum();
    fireEvent.change(titleField(), { target: { value: 'Two' } });
    await saveToComputer();
    expect([...folder.keys()]).toEqual(['one', 'two']);
    expect(folder.get('one')).toBe(one);
  });

  it('after an import', async () => {
    folder.set('one', one);
    render(<App />);
    await openFromSidebar('One');
    await waitFor(() => expect(titleField().value).toBe('One'));
    await importFile('two.xml', albumXml('Two', 'b'));
    await saveToComputer();
    expect([...folder.keys()]).toEqual(['one', 'two']);
    expect(folder.get('one')).toBe(one);
  });

  it('after a switch to another feed type, and the opened feed is on screen', async () => {
    folder.set('one', one);
    folder.set('label', publisherXml('Catalog', 'p'));
    render(<App />);
    await openFromSidebar('One');
    await waitFor(() => expect(titleField().value).toBe('One'));
    // No publisher feed before this one: the app used to put an empty one over it.
    await openFromSidebar('Catalog');
    expect(await screen.findByDisplayValue('Catalog')).toBeInTheDocument();
    await saveToComputer();
    expect([...folder.keys()]).toEqual(['one', 'label']);
    expect(folder.get('one')).toBe(one);
    expect(folder.get('label')).toContain('<title>Catalog</title>');
  });
});

it('a save that fails says so', async () => {
  render(<App />);
  await importFile('one.xml', albumXml('One', 'a'));
  fail.save = true;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await saveTo(/Computer/, /Could not save to your computer: No space left on device \(os error 28\)/);
  expect(screen.queryByText('Saved to computer')).not.toBeInTheDocument();
});

// Zoom makes the page narrower than the window can be. The sidebar lies over the editor there.
describe('the sidebar when zoomed in', () => {
  const wide = window.matchMedia;
  afterEach(() => { window.matchMedia = wide; });
  const isOpen = () => screen.queryByRole('button', { name: 'Close sidebar' }) !== null;

  it('closes with Escape and when a feed is opened, and gives the focus to its button', async () => {
    mockViewport(600);
    folder.set('first', albumXml('First', '11111111-1111-4111-8111-111111111111'));
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Open sidebar' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Close sidebar' }), { key: 'Escape' });
    expect(isOpen()).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Open sidebar' }));
    fireEvent.keyDown(await screen.findByRole('button', { name: 'First' }), { key: 'Escape' });
    expect(isOpen()).toBe(false);
    expect(screen.getByRole('button', { name: 'Open sidebar' })).toHaveFocus();

    await openFromSidebar('First');
    await waitFor(() => expect(titleField().value).toBe('First'));
    expect(isOpen()).toBe(false);
  });

  it('closes when the focus goes on into the editor, and leaves the focus there', async () => {
    mockViewport(600);
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Open sidebar' }));
    act(() => titleField().focus());
    expect(isOpen()).toBe(false);
    expect(titleField()).toHaveFocus();
  });

  it('stays open at full width', async () => {
    folder.set('first', albumXml('First', '11111111-1111-4111-8111-111111111111'));
    render(<App />);
    await openFromSidebar('First');
    await waitFor(() => expect(titleField().value).toBe('First'));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Close sidebar' }), { key: 'Escape' });
    act(() => titleField().focus());
    expect(isOpen()).toBe(true);
  });
});
