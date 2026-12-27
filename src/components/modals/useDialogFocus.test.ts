import { describe, expect, it } from 'vitest';
import { nextInTrap } from './useDialogFocus';

const dialog = 'dialog', first = 'first', middle = 'middle', last = 'last', outside = 'outside';
const stops = [first, middle, last];

describe('nextInTrap', () => {
  it.each([
    // [the focus is on, Shift, where the trap sends it (null: the browser moves it)]
    [last, false, first],
    [first, true, last],
    [middle, false, null],
    [middle, true, null],
    [first, false, null],
    [last, true, null],
    // The dialog itself has the focus when it opens.
    [dialog, false, null],
    [dialog, true, last],
    // Out of the dialog, for example after a click on the page behind it.
    [outside, false, first],
    [outside, true, last],
  ])('from %s, Shift %s: %s', (active, shift, expected) => {
    expect(nextInTrap(stops, active, { shift, onDialog: active === dialog, outside: active === outside })).toBe(expected);
  });

  it('has one stop only: stays on it', () => {
    expect(nextInTrap([first], first, { shift: false, onDialog: false, outside: false })).toBe(first);
  });
});
