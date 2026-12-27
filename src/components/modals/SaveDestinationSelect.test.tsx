import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '../../test/utils';
import { SaveDestinationSelect } from './SaveDestinationSelect';

const OPTIONS = [
  { value: 'local', label: 'Local Storage', blurb: 'Here' },
  { value: 'download', label: 'Download XML', blurb: 'A file' },
  { value: 'hosted', label: 'Host on MSP', blurb: 'A URL' }
];

function setup(value = 'local') {
  const onChange = vi.fn();
  render(<SaveDestinationSelect options={OPTIONS} value={value} onChange={onChange} />);
  return { onChange, box: screen.getByRole('combobox', { name: /Save Destination/ }) };
}

describe('SaveDestinationSelect by keyboard', () => {
  it('takes the marked option with Tab', () => {
    const { onChange, box } = setup();
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Tab' });
    expect(onChange).toHaveBeenCalledExactlyOnceWith('download');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  // A change to the same value would clear the result of an upload that just ended.
  it('reports no change when Tab leaves the option that is chosen already', () => {
    const { onChange, box } = setup('hosted');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.keyDown(box, { key: 'Tab' });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('closes the list with Escape and changes nothing', () => {
    const { onChange, box } = setup();
    fireEvent.keyDown(box, { key: 'End' });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
