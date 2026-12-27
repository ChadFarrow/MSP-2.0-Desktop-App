import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '../../test/utils';
import { KeyStorageModal } from './KeyStorageModal';
import { unlockStoredKey } from '../../utils/tauriNostr';

vi.mock('../../utils/tauriNostr', async original => ({
  ...(await original<typeof import('../../utils/tauriNostr')>()),
  unlockStoredKey: vi.fn(),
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
    expect(screen.getByRole('button', { name: 'Remove the key of Main' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove the key of Work' })).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove the key of Main' }));
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });
});
