import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '../../test/utils';
import { NostrConnectModal } from './NostrConnectModal';
import { checkStoredKey, removeStoredKey } from '../../utils/tauriNostr';

const keys = [
  { pubkey: '1'.repeat(64), label: 'Main', mode: 'password' },
  { pubkey: '2'.repeat(64), label: 'Work', mode: 'password' },
];

vi.mock('../../store/nostrStore', () => {
  // One object, as in the store: a new function at each render starts the key check again.
  const nostr = { state: { isLoggedIn: false, isLoading: false, error: null }, login: vi.fn(), loginWithNip46: vi.fn(), loginWithProfile: vi.fn() };
  return { useNostr: () => nostr };
});
vi.mock('../../utils/nostrSync', () => ({ fetchNostrProfile: vi.fn().mockResolvedValue(null) }));
vi.mock('../../utils/tauriNostr', () => ({
  isTauri: () => true,
  tryAutoUnlockStoredKey: vi.fn(async () => ({ success: false, storedKeyInfo: { keys } })),
  checkStoredKey: vi.fn(),
  removeStoredKey: vi.fn(),
}));

describe('NostrConnectModal saved keys', () => {
  it('keeps the focus on a control through Cancel, a second question and the removal', async () => {
    let answer: (info: unknown) => void = () => {};
    vi.mocked(checkStoredKey).mockReturnValue(new Promise(resolve => { answer = resolve; }) as never);
    vi.mocked(removeStoredKey).mockResolvedValue(undefined as never);
    render(<NostrConnectModal onClose={vi.fn()} />);

    const ask = async () => fireEvent.click(await screen.findByRole('button', { name: /^Remove the saved key of Main, npub1/ }));
    await ask();
    const cancel = screen.getByRole('button', { name: /^Cancel: keep the saved key of Main/ });
    expect(cancel).toHaveFocus();
    fireEvent.click(cancel);
    expect(screen.getByRole('button', { name: /^Remove the saved key of Main/ })).toHaveFocus();
    expect(removeStoredKey).not.toHaveBeenCalled();

    await ask();
    fireEvent.click(screen.getByText('Remove'));
    // The new list is still on its way.
    await waitFor(() => expect(screen.getByText(/The saved key of Main is removed/).closest('[role=status]')).not.toBeNull());
    expect(removeStoredKey).toHaveBeenCalledWith(keys[0].pubkey);
    expect(screen.getByLabelText('Private Key')).toHaveFocus();
    await act(async () => answer({ keys: [keys[1]] }));
    expect(screen.getByLabelText('Private Key')).toHaveFocus();
    expect(screen.queryByRole('button', { name: /saved key of Main/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Unlock Work/ })).toBeInTheDocument();
  });

  it('says why a key was not removed', async () => {
    vi.mocked(removeStoredKey).mockRejectedValue(new Error('The key store is locked'));
    render(<NostrConnectModal onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Remove the saved key of Work/ }));
    fireEvent.click(screen.getByText('Remove'));
    expect((await screen.findByText(/The key store is locked/)).closest('[role=status]')).not.toBeNull();
    expect(screen.queryByText(/is removed/)).toBeNull();
  });
});
