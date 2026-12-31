import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDialogSteps } from './dialogSteps';

const opened = () => {
  const steps = createDialogSteps();
  steps.open();
  return steps;
};

describe('the delayed close of the Save dialog', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('closes an open dialog once, after the delay', () => {
    const close = vi.fn();
    const steps = opened();
    steps.closeAfter(steps.begin(), close, 1500);
    vi.advanceTimersByTime(1499);
    expect(close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5000);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('closes nothing when the dialog ended first: the next dialog stays open', () => {
    const close = vi.fn();
    const steps = opened();
    steps.closeAfter(steps.begin(), close, 1500);
    steps.end();
    vi.advanceTimersByTime(5000);
    expect(close).not.toHaveBeenCalled();
  });

  it('starts nothing for a save that finished after its dialog', () => {
    const close = vi.fn();
    const steps = opened();
    const save = steps.begin();
    steps.end();
    steps.closeAfter(save, close, 1500);
    vi.advanceTimersByTime(5000);
    expect(close).not.toHaveBeenCalled();
  });

  it('closes nothing when the person went on, before or after the save finished', () => {
    const close = vi.fn();
    const steps = opened();
    steps.closeAfter(steps.begin(), close, 1500);
    const slowSave = steps.begin();
    steps.begin();
    steps.closeAfter(slowSave, close, 1500);
    vi.advanceTimersByTime(5000);
    expect(close).not.toHaveBeenCalled();
  });

  it('closes nothing when the person opened the help, but the step goes on', () => {
    const close = vi.fn();
    const steps = opened();
    const save = steps.begin();
    steps.keepOpen();
    expect(steps.isCurrent(save)).toBe(true);
    steps.closeAfter(save, close, 1500);
    vi.advanceTimersByTime(5000);
    expect(close).not.toHaveBeenCalled();
    steps.closeAfter(steps.begin(), close, 1500);
    steps.keepOpen();
    vi.advanceTimersByTime(5000);
    expect(close).not.toHaveBeenCalled();
    steps.closeAfter(steps.begin(), close, 1500);
    vi.advanceTimersByTime(1500);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('works after the open, end, open of React StrictMode', () => {
    const close = vi.fn();
    const steps = opened();
    steps.end();
    steps.open();
    steps.closeAfter(steps.begin(), close, 1500);
    vi.advanceTimersByTime(1500);
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe('a slow answer', () => {
  it('counts only for the last step of an open dialog', () => {
    const steps = opened();
    const first = steps.begin();
    expect(steps.isCurrent(first)).toBe(true);
    const second = steps.begin();
    expect(steps.isCurrent(first)).toBe(false);
    expect(steps.isCurrent(second)).toBe(true);
    steps.end();
    expect(steps.isCurrent(second)).toBe(false);
  });
});
