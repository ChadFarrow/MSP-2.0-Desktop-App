import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '../../test/utils';
import { KeyStorageModal } from './KeyStorageModal';
import { removeStoredKey, unlockStoredKey } from '../../utils/tauriNostr';

vi.mock('../../utils/tauriNostr', async original => ({
  ...(await original<typeof import('../../utils/tauriNostr')>()),
  unlockStoredKey: vi.fn(),
  removeStoredKey: vi.fn(),
}));
vi.mock('../../utils/nostrSync', async original => ({
  ...(await original<typeof import('../../utils/nostrSync')>()),
  fetchNostrProfile: vi.fn().mockResolvedValue(null),
}));

const key = (digit: string, label: string, mode: 'password' | 'device') => ({ pubkey: digit.repeat(64), label, mode });
const keys = [key('1', 'Main', 'device'), key('2', 'Work', 'password')];

function open(mode: 'unlock' | 'manage') {
  render(<KeyStorageModal isOpen onClose={vi.fn()} mode={mode} storedKeyInfo={{ keys } as never} />);
}

describe('KeyStorageModal', () => {
  it('chooses the account with radio buttons', async () => {
    open('unlock');
    expect(screen.getByRole('radiogroup', { name: 'Account' })).toBeInTheDocument();
    const main = await screen.findByRole('radio', { name: /Main/ });
    const work = screen.getByRole('radio', { name: /Work/ });
    expect(main).toBeChecked();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();

    // The arrows move a radio group; the password field that comes must not take the focus.
    work.focus();
    fireEvent.keyDown(work, { key: 'ArrowDown' });
    fireEvent.click(work);
    expect(work).toBeChecked();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(work).toHaveFocus();
  });

  it('unlocks the chosen account, and says when that failed', async () => {
    vi.mocked(unlockStoredKey).mockRejectedValue(new Error('Wrong password'));
    open('unlock');
    fireEvent.click(await screen.findByRole('radio', { name: /Work/ }));
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'not-a-real-one' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    await waitFor(() => expect(unlockStoredKey).toHaveBeenCalledWith('2'.repeat(64), 'not-a-real-one'));
    expect((await screen.findByText(/Wrong password/)).closest('[role="status"]')).not.toBeNull();
  });

  it('names the account on each remove button', () => {
    open('manage');
    expect(screen.getByRole('button', { name: /^Remove the key of Main, npub1/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Remove the key of Work, npub1/ })).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Remove the key of Main/ }));
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('gives the focus a place after Cancel and after a removal, and says what is removed', async () => {
    vi.mocked(removeStoredKey).mockResolvedValue(undefined as never);
    open('manage');
    fireEvent.click(screen.getByRole('button', { name: /Remove the key of Work/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(removeStoredKey).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Remove the key of Work/ })).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: /Remove the key of Work/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, Remove Key' }));
    expect((await screen.findByText(/The key of Work is removed/)).closest('[role="status"]')).not.toBeNull();
    expect(removeStoredKey).toHaveBeenCalledWith('2'.repeat(64));
    expect(document.activeElement?.tagName).toBe('BUTTON');
    expect(document.activeElement).toHaveTextContent('Close');
  });

  it('shows the account that Unlock uses when the last choice is no longer in the list', async () => {
    const all = [...keys, key('3', 'Third', 'device')];
    const modal = (without: string) => (
      <KeyStorageModal isOpen onClose={vi.fn()} mode="unlock" excludePubkey={without} storedKeyInfo={{ keys: all } as never} />
    );
    const { rerender } = render(modal('1'.repeat(64)));
    fireEvent.click(await screen.findByRole('radio', { name: /Third/ }));
    rerender(modal('3'.repeat(64)));
    expect(screen.getByRole('radio', { name: /Main/ })).toBeChecked();
  });
});
