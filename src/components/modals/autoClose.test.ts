import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAutoClose } from './autoClose';

describe('the delayed close of the Save dialog', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('closes an open dialog once, after the delay', () => {
    const close = vi.fn();
    const autoClose = createAutoClose();
    autoClose.open();
    autoClose.start(close, 1500);
    vi.advanceTimersByTime(1499);
    expect(close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5000);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('closes nothing when the dialog ended first: the next dialog stays open', () => {
    const close = vi.fn();
    const autoClose = createAutoClose();
    autoClose.open();
    autoClose.start(close, 1500);
    autoClose.end();
    vi.advanceTimersByTime(5000);
    expect(close).not.toHaveBeenCalled();
  });

  it('starts nothing for a save that finished after its dialog', () => {
    const close = vi.fn();
    const autoClose = createAutoClose();
    autoClose.open();
    autoClose.end();
    autoClose.start(close, 1500);
    vi.advanceTimersByTime(5000);
    expect(close).not.toHaveBeenCalled();
  });

  it('works after the open, end, open of React StrictMode', () => {
    const close = vi.fn();
    const autoClose = createAutoClose();
    autoClose.open();
    autoClose.end();
    autoClose.open();
    autoClose.start(close, 1500);
    vi.advanceTimersByTime(1500);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
