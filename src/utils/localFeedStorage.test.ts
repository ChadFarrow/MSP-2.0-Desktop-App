import { describe, it, expect, vi, beforeEach } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { saveFeedLocal, loadFeedLocal, deleteFeedLocal, type LocalFileRef } from './localFeedStorage';
import { createEmptyAlbum } from '../types/feed';
import { generateRssFeed } from './xmlGenerator';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const onDisk = (id: string, guid: string | null = 'a', file_name: string | null = `${id}.xml`) => ({
  id, guid, file_name, title: 'T', feed_type: 'album', xml: '<rss/>', created_at: 1, updated_at: 1
});
const save = (downloadName?: string, localFile?: LocalFileRef) =>
  saveFeedLocal({ title: 'T', feedType: 'album', xml: '<rss/>', downloadName, localFile });

let stored: Map<string, string>;
beforeEach(() => {
  stored = new Map();
  vi.mocked(localStorage.getItem).mockImplementation(key => stored.get(key) ?? null);
  vi.mocked(localStorage.setItem).mockImplementation((key, value) => void stored.set(key, value));
});

describe('the download name of a local feed', () => {
  it('is the local file name when nothing else is known, without a browser number', async () => {
    vi.mocked(invoke).mockResolvedValueOnce(onDisk('My_Album')).mockResolvedValueOnce(onDisk('feed (1)'));
    expect((await loadFeedLocal('My_Album')).sourceFileName).toBe('My_Album.xml');
    expect((await loadFeedLocal('feed (1)')).sourceFileName).toBe('feed.xml');
  });

  it('is none for a feed in the old .json format, whose id is no name', async () => {
    vi.mocked(invoke).mockResolvedValueOnce(onDisk('1234-uuid', null, null));
    expect((await loadFeedLocal('1234-uuid')).sourceFileName).toBeUndefined();
  });

  it('is remembered when the local file has another name, until the feed is deleted', async () => {
    vi.mocked(invoke).mockResolvedValue(onDisk('my_album'));
    expect(await save('feed.rss')).toMatchObject({ localFile: { id: 'my_album', guid: 'a' }, sourceFileName: 'feed.rss' });
    expect((await loadFeedLocal('my_album')).sourceFileName).toBe('feed.rss');
    await deleteFeedLocal('my_album');
    expect((await loadFeedLocal('my_album')).sourceFileName).toBe('my_album.xml');
  });

  it('is none for a feed that had no title when it was saved first', async () => {
    vi.mocked(invoke).mockResolvedValue(onDisk('untitled_2'));
    expect((await save()).sourceFileName).toBeUndefined();
    expect((await loadFeedLocal('untitled_2')).sourceFileName).toBeUndefined();
    vi.mocked(invoke).mockResolvedValue(onDisk('untitled_live'));
    expect((await loadFeedLocal('untitled_live')).sourceFileName).toBe('untitled_live.xml');
  });

  it('does not go to another feed that the user put under the same name', async () => {
    vi.mocked(invoke).mockResolvedValueOnce(onDisk('my_album')).mockResolvedValueOnce(onDisk('my_album', 'b'));
    await save('feed.xml');
    expect((await loadFeedLocal('my_album')).sourceFileName).toBe('my_album.xml');
  });

  it.each(['not json', 'null', '[]', '"text"', '{"my_album":null}'])('survives a damaged store: %s', async text => {
    stored.set('msp2-local-feed-names', text);
    vi.mocked(invoke).mockResolvedValue(onDisk('my_album'));
    expect((await loadFeedLocal('my_album')).sourceFileName).toBe('my_album.xml');
    await save('feed.xml');
    expect((await loadFeedLocal('my_album')).sourceFileName).toBe('feed.xml');
  });
});

it.each([
  [undefined, null],
  [{ id: 'x' }, { id: 'x', guid: null }],
  [{ id: 7, guid: 'a' }, null],
  ['x', null],
])('sends the file of a stored draft only in a form that Rust can read: %j', async (localFile, current) => {
  vi.mocked(invoke).mockResolvedValue(onDisk('x'));
  await save('x.xml', localFile as LocalFileRef);
  expect(invoke).toHaveBeenCalledWith('save_feed_local', expect.objectContaining({ current }));
});

it('the local file never reaches the XML', () => {
  const album = { ...createEmptyAlbum(), title: 'A' };
  expect(generateRssFeed({ ...album, localFile: { id: 'secret', guid: null } })).toBe(generateRssFeed(album));
});
