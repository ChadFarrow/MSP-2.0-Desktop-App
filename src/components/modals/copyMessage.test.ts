import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyMessage } from './copyMessage';

describe('copyMessage', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('says that the text was copied', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await copyMessage('<rss/>', 'Copied to clipboard')).toEqual({ type: 'success', text: 'Copied to clipboard' });
    expect(writeText).toHaveBeenCalledWith('<rss/>');
  });

  it.each([
    ['refuses', { clipboard: { writeText: () => Promise.reject(new Error('denied')) } }],
    ['has no clipboard', {}]
  ])('says that it failed when the browser %s', async (_name, browser) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('navigator', browser);
    expect(await copyMessage('<rss/>', 'Copied to clipboard')).toEqual({ type: 'error', text: 'Failed to copy' });
  });
});
