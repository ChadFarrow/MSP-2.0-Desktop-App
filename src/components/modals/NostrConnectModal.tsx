import { useState, useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import { useNostr } from '../../store/nostrStore';
import { hasNip07Extension } from '../../utils/nostrSigner';
import { ModalWrapper } from './ModalWrapper';
import { LiveStatus } from '../LiveStatus';
import {
  isTauri,
  loginWithNsec,
  loginWithHex,
  checkStoredKey,
  tryAutoUnlockStoredKey,
  removeStoredKey,
  type NostrProfile,
  type StoredKeyInfo,
} from '../../utils/tauriNostr';
import { KeyStorageModal } from './KeyStorageModal';
import { extractErrorMessage } from '../../utils/errorHandling';
import { hexToNpub, truncateNpub } from '../../utils/nostr';
import { fetchNostrProfile } from '../../utils/nostrSync';

interface NostrConnectModalProps {
  onClose: () => void;
  excludePubkey?: string;
}

type Tab = 'extension' | 'remote' | 'nsec';

export function NostrConnectModal({ onClose, excludePubkey }: NostrConnectModalProps) {
  const { state, login, loginWithNip46, loginWithProfile } = useNostr();
  const [tab, setTab] = useState<Tab>(() => {
    // Default to nsec on Tauri, extension if available, otherwise remote
    if (isTauri()) return 'nsec';
    return hasNip07Extension() ? 'extension' : 'remote';
  });
  const [bunkerUri, setBunkerUri] = useState('');
  const [connectUri, setConnectUri] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Nsec login state
  const [nsecInput, setNsecInput] = useState('');
  const [storedKeyInfo, setStoredKeyInfo] = useState<StoredKeyInfo | null>(null);
  const [showUnlockModal, setShowUnlockModal] = useState(false);
  const [unlockPubkey, setUnlockPubkey] = useState<string | null>(null);
  const [confirmRemovePubkey, setConfirmRemovePubkey] = useState<string | null>(null);
  const [keptPubkey, setKeptPubkey] = useState<string | null>(null);
  const [removedName, setRemovedName] = useState('');
  const nsecRef = useRef<HTMLInputElement>(null);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [pendingNsec, setPendingNsec] = useState<string | null>(null);
  const [checkingStoredKey, setCheckingStoredKey] = useState(isTauri());

  const [keyProfiles, setKeyProfiles] = useState<Record<string, { name?: string; picture?: string }>>({});

  const hasExtension = hasNip07Extension();
  const isDesktop = isTauri();

  // Check for stored key on mount (Tauri only)
  useEffect(() => {
    if (!isDesktop) return;

    const checkKey = async () => {
      setConnecting(true);
      try {
        const result = await tryAutoUnlockStoredKey();
        setStoredKeyInfo(result.storedKeyInfo);

        if (result.success && result.profile) {
          loginWithProfile(result.profile);
          onClose();
          return;
        }
        // Don't auto-show unlock modal — let user see login options first
        // They can click "Unlock" in the stored key notice
      } finally {
        setConnecting(false);
        setCheckingStoredKey(false);
      }
    };

    checkKey();
  }, [isDesktop, loginWithProfile, onClose]);

  // Fetch Nostr profiles for stored keys
  useEffect(() => {
    if (!storedKeyInfo?.keys?.length) return;
    for (const key of storedKeyInfo.keys) {
      fetchNostrProfile(key.pubkey).then((profile) => {
        if (profile) {
          setKeyProfiles(prev => ({
            ...prev,
            [key.pubkey]: {
              name: profile.display_name || profile.name,
              picture: profile.picture,
            }
          }));
        }
      }).catch((err) => {
        // Profile fetch is best-effort decoration; the key list still works without it
        console.warn('Failed to fetch Nostr profile:', err);
      });
    }
  }, [storedKeyInfo]);

  // Generate QR code when connectUri changes
  useEffect(() => {
    if (connectUri && canvasRef.current) {
      QRCode.toCanvas(canvasRef.current, connectUri, {
        width: 256,
        margin: 2,
        color: {
          dark: '#000000',
          light: '#ffffff',
        },
      }).catch(err => {
        console.error('Failed to generate QR code:', err);
      });
    }
  }, [connectUri]);

  // Close modal on successful login (but not if we're showing the save modal)
  useEffect(() => {
    if (state.isLoggedIn && !state.isLoading && !showSaveModal && !pendingNsec) {
      onClose();
    }
  }, [state.isLoggedIn, state.isLoading, onClose, showSaveModal, pendingNsec]);

  // Handle errors from state
  useEffect(() => {
    if (state.error) {
      setError(state.error);
      setConnecting(false);
    }
  }, [state.error]);

  const handleExtensionLogin = async () => {
    setError(null);
    setConnecting(true);
    try {
      await login();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Login failed');
    } finally {
      setConnecting(false);
    }
  };

  const handleBunkerLogin = async () => {
    if (!bunkerUri.trim()) {
      setError('Please enter a bunker URI');
      return;
    }
    setError(null);
    setConnecting(true);
    try {
      await loginWithNip46(bunkerUri.trim());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Connection failed');
      setConnecting(false);
    }
  };

  const handleGenerateQR = async () => {
    setError(null);
    setConnecting(true);
    setConnectUri(null);

    try {
      await loginWithNip46(undefined, (uri) => {
        setConnectUri(uri);
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Connection failed');
      setConnecting(false);
    }
  };

  const handleCopyUri = async () => {
    if (connectUri) {
      try {
        await navigator.clipboard.writeText(connectUri);
      } catch {
        // Fallback for older browsers
        const textArea = document.createElement('textarea');
        textArea.value = connectUri;
        document.body.appendChild(textArea);
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
      }
    }
  };

  const handleCancel = () => {
    setConnecting(false);
    setConnectUri(null);
    setError(null);
  };

  const handleNsecLogin = async () => {
    if (!nsecInput.trim()) {
      setError('Please enter your private key');
      return;
    }

    setError(null);
    setConnecting(true);

    try {
      let profile: NostrProfile;
      const trimmedKey = nsecInput.trim();
      const isNsec = trimmedKey.startsWith('nsec1');
      const shouldOfferSave = isNsec;

      // Set pendingNsec BEFORE login so the useEffect doesn't auto-close
      if (shouldOfferSave) {
        setPendingNsec(trimmedKey);
      }

      if (isNsec) {
        profile = await loginWithNsec(trimmedKey);
      } else if (/^[0-9a-fA-F]{64}$/.test(trimmedKey)) {
        profile = await loginWithHex(trimmedKey);
      } else {
        throw new Error('Invalid key format. Use nsec1... or 64-character hex.');
      }

      setNsecInput('');
      loginWithProfile(profile);

      // Show save modal or close
      if (shouldOfferSave) {
        setShowSaveModal(true);
      } else {
        onClose();
      }
    } catch (e) {
      setPendingNsec(null);
      setError(extractErrorMessage(e, 'Login failed'));
    } finally {
      setConnecting(false);
    }
  };

  const handleUnlock = (profile: NostrProfile) => {
    loginWithProfile(profile);
    setShowUnlockModal(false);
    onClose();
  };

  const handleUnlockModalClose = () => {
    setShowUnlockModal(false);
    setUnlockPubkey(null);
    // Stay on modal so user can enter nsec manually
  };

  const handleSaveModalClose = () => {
    setShowSaveModal(false);
    setPendingNsec(null);
    onClose();
  };

  const handleKeySaved = async () => {
    setPendingNsec(null);
    // Refresh stored key info
    try {
      const keyInfo = await checkStoredKey();
      setStoredKeyInfo(keyInfo);
    } catch {
      // Ignore
    }
    onClose();
  };

  // The call is as it was; the rest says what happened and gives the focus a place,
  // because the button that had it is gone.
  const handleRemoveStoredKey = async (pubkey: string, name: string) => {
    setError(null);
    try {
      await removeStoredKey(pubkey);
      setConfirmRemovePubkey(null);
      setRemovedName(name);
      nsecRef.current?.focus();
    } catch (e) {
      setError(extractErrorMessage(e, 'Failed to remove key'));
      return;
    }
    // The key is gone, also when the new list does not come.
    setStoredKeyInfo(prev => prev && { ...prev, keys: prev.keys.filter(k => k.pubkey !== pubkey) });
    try {
      setStoredKeyInfo(await checkStoredKey());
    } catch (e) {
      console.warn('Failed to read the saved keys again:', e);
    }
  };

  const visibleKeys = storedKeyInfo?.keys?.filter(k => k.pubkey !== excludePubkey) ?? [];

  // Show loading while checking for stored key
  if (checkingStoredKey) {
    return (
      <ModalWrapper
        isOpen={true}
        onClose={onClose}
        title="Sign in with Nostr"
        className="nostr-connect-modal"
      >
        <div className="nostr-connect-loading">
          <p>Checking for saved key...</p>
        </div>
      </ModalWrapper>
    );
  }

  return (
    <>
      <ModalWrapper
        isOpen={true}
        onClose={onClose}
        title="Sign in with Nostr"
        className="nostr-connect-modal"
        footer={
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
        }
      >
        <div className="modal-tabs">
          {isDesktop && (
            <button
              className={`modal-tab ${tab === 'nsec' ? 'active' : ''}`}
              aria-pressed={tab === 'nsec'}
              onClick={() => { setTab('nsec'); setError(null); setConnectUri(null); }}
            >
              Private Key
            </button>
          )}
          {!isDesktop && (
            <button
              className={`modal-tab ${tab === 'extension' ? 'active' : ''}`}
              aria-pressed={tab === 'extension'}
              onClick={() => { setTab('extension'); setError(null); setConnectUri(null); }}
            >
              Browser Extension
            </button>
          )}
          <button
            className={`modal-tab ${tab === 'remote' ? 'active' : ''}`}
            aria-pressed={tab === 'remote'}
            onClick={() => { setTab('remote'); setError(null); setConnectUri(null); }}
          >
            Remote Signer
          </button>
        </div>

        {tab === 'nsec' && isDesktop ? (
          <div className="nostr-connect-nsec">
            <p className="connect-description">
              Enter your Nostr private key (nsec) to sign in. Your key will be encrypted and stored securely on this device.
            </p>

            <LiveStatus>
              {removedName && <p className="connect-description">✓ The saved key of {removedName} is removed.</p>}
            </LiveStatus>

            {visibleKeys.length > 0 && (
              <div className="stored-key-notice">
                <p style={{ marginBottom: '8px' }}>Saved key{visibleKeys.length > 1 ? 's' : ''}:</p>
                {visibleKeys.map((key) => {
                  const profile = keyProfiles[key.pubkey];
                  const npub = hexToNpub(key.pubkey);
                  const isConfirming = confirmRemovePubkey === key.pubkey;
                  const name = profile?.name || key.label || truncateNpub(npub);
                  // Two keys can have the same name, so a button that is only heard says the npub too.
                  const who = name === truncateNpub(npub) ? name : `${name}, ${truncateNpub(npub)}`;
                  return (
                    <div
                      key={key.pubkey}
                      style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}
                    >
                      {profile?.picture ? (
                        <img
                          src={profile.picture}
                          alt=""
                          style={{ width: '28px', height: '28px', borderRadius: '50%', objectFit: 'cover' }}
                        />
                      ) : (
                        <span style={{ width: '28px', height: '28px', borderRadius: '50%', backgroundColor: 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem' }}>
                          🔑
                        </span>
                      )}
                      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '0.875rem' }}>
                        {name}
                        {!isConfirming && (
                          <button className="link-btn link-btn-remove" onClick={() => { setConfirmRemovePubkey(key.pubkey); setKeptPubkey(null); setRemovedName(''); }} autoFocus={keptPubkey === key.pubkey} title="Remove saved key" aria-label={`Remove the saved key of ${who}`}>✕</button>
                        )}
                      </span>
                      {isConfirming ? (
                        <>
                          <button className="link-btn" aria-label={`Remove the saved key of ${who}`} style={{ color: 'var(--error)' }} onClick={() => handleRemoveStoredKey(key.pubkey, name)}>Remove</button>
                          {/* The ✕ that had the focus is gone. Cancel takes it, so a held Enter removes nothing. */}
                          <button className="link-btn" autoFocus aria-label={`Cancel: keep the saved key of ${who}`} onClick={() => { setKeptPubkey(key.pubkey); setConfirmRemovePubkey(null); }}>Cancel</button>
                        </>
                      ) : (
                        <button className="link-btn" aria-label={`Unlock ${who}`} onClick={() => { setUnlockPubkey(key.pubkey); setShowUnlockModal(true); }}>Unlock</button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="form-group">
              <label htmlFor="nsec-input">Private Key</label>
              <input
                id="nsec-input"
                ref={nsecRef}
                type="password"
                className="form-input"
                placeholder="nsec1... or hex private key"
                value={nsecInput}
                onChange={e => setNsecInput(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && !connecting && handleNsecLogin()}
                readOnly={connecting}
                autoFocus
              />
            </div>

            <button
              className="btn btn-primary btn-large"
              onClick={handleNsecLogin}
              disabled={connecting || !nsecInput.trim()}
            >
              {connecting ? 'Connecting...' : 'Sign In'}
            </button>

            <div className="security-note">
              Your private key is encrypted with XChaCha20-Poly1305 and never leaves this device.
            </div>
          </div>
        ) : tab === 'extension' ? (
          <div className="nostr-connect-extension">
              <p className="connect-description">
                Connect using a NIP-07 browser extension like Alby, nos2x, or Nostr Connect.
              </p>

              {!hasExtension && (
                <div className="connect-warning">
                  No Nostr extension detected. Install one to use this method, or use Remote Signer for mobile.
                </div>
              )}

              <button
                className="btn btn-primary btn-large"
                onClick={handleExtensionLogin}
                disabled={!hasExtension || connecting}
              >
                {connecting ? 'Connecting...' : 'Connect with Extension'}
              </button>
            </div>
          ) : (
            <div className="nostr-connect-remote">
              {!connectUri ? (
                <>
                  <p className="connect-description">
                    Connect using a remote signer like Primal (iOS/Android), Amber (Android), Clave (iOS), or any NIP-46 compatible app.
                  </p>

                  <div className="connect-option">
                    <h3>Option 1: Scan QR Code</h3>
                    <p>Generate a connection QR code to scan with your signer app.</p>
                    <button
                      className="btn btn-primary"
                      onClick={handleGenerateQR}
                      disabled={connecting}
                    >
                      {connecting ? 'Generating...' : 'Generate QR Code'}
                    </button>
                  </div>

                  <div className="connect-divider">
                    <span>or</span>
                  </div>

                  <div className="connect-option">
                    <h3>Option 2: Paste Bunker URI</h3>
                    <p>Paste a bunker:// URI from your signer app.</p>
                    <input
                      type="text"
                      className="form-input"
                      aria-label="Bunker URI"
                      placeholder="bunker://..."
                      value={bunkerUri}
                      onChange={e => setBunkerUri(e.target.value)}
                      disabled={connecting}
                    />
                    <button
                      className="btn btn-primary"
                      onClick={handleBunkerLogin}
                      disabled={connecting || !bunkerUri.trim()}
                      style={{ marginTop: '8px' }}
                    >
                      {connecting ? 'Connecting...' : 'Connect'}
                    </button>
                  </div>
                </>
              ) : (
                <div className="connect-qr-container">
                  <p className="connect-description">
                    Scan this QR code with your Nostr signer app (Amber, Primal, Clave, etc.)
                  </p>

                  <div className="qr-code-wrapper">
                    <canvas ref={canvasRef} role="img" aria-label="QR code with the connection URI" />
                  </div>

                  <p className="connect-waiting" aria-hidden="true">
                    Waiting for connection...
                  </p>

                  <div className="connect-qr-actions">
                    <button className="btn btn-secondary" onClick={handleCopyUri}>
                      Copy URI
                    </button>
                    <button className="btn btn-secondary" onClick={handleCancel}>
                      Cancel
                    </button>
                  </div>

                  <details className="connect-uri-details">
                    <summary>Show connection URI</summary>
                    <code className="connect-uri-code">{connectUri}</code>
                  </details>
                </div>
              )}
            </div>
          )}

          {/* Always here, so that the text is spoken when it comes; the line below the QR code shows it. */}
          <LiveStatus>{connectUri && !error && <span className="spoken-only">Waiting for connection...</span>}</LiveStatus>
          <LiveStatus>
            {error && (
              <div className="connect-error">
                ⚠ {error}
              </div>
            )}
          </LiveStatus>
      </ModalWrapper>

      {/* Unlock modal for password-protected stored key */}
      <KeyStorageModal
        isOpen={showUnlockModal}
        onClose={handleUnlockModalClose}
        mode="unlock"
        storedKeyInfo={unlockPubkey && storedKeyInfo
          ? { keys: storedKeyInfo.keys.filter(k => k.pubkey === unlockPubkey) }
          : storedKeyInfo || undefined}
        onUnlock={handleUnlock}
      />

      {/* Save modal after successful login */}
      <KeyStorageModal
        isOpen={showSaveModal}
        onClose={handleSaveModalClose}
        mode="save"
        nsecToStore={pendingNsec || undefined}
        onKeySaved={handleKeySaved}
      />
    </>
  );
}
