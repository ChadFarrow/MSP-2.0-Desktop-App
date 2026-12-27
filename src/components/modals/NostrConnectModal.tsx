import { useState, useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import { useNostr } from '../../store/nostrStore';
import { hasNip07Extension } from '../../utils/nostrSigner';
import { ModalWrapper } from './ModalWrapper';
import { LiveStatus } from '../LiveStatus';

interface NostrConnectModalProps {
  onClose: () => void;
}

type Tab = 'extension' | 'remote';

export function NostrConnectModal({ onClose }: NostrConnectModalProps) {
  const { state, login, loginWithNip46 } = useNostr();
  const [tab, setTab] = useState<Tab>(() => {
    // Default to remote on mobile (no extension), extension on desktop
    return hasNip07Extension() ? 'extension' : 'remote';
  });
  const [bunkerUri, setBunkerUri] = useState('');
  const [connectUri, setConnectUri] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const hasExtension = hasNip07Extension();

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

  // Close modal on successful login
  useEffect(() => {
    if (state.isLoggedIn && !state.isLoading) {
      onClose();
    }
  }, [state.isLoggedIn, state.isLoading, onClose]);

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

  return (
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
        <button
          className={`modal-tab ${tab === 'extension' ? 'active' : ''}`}
          aria-pressed={tab === 'extension'}
          onClick={() => { setTab('extension'); setError(null); setConnectUri(null); }}
        >
          Browser Extension
        </button>
        <button
          className={`modal-tab ${tab === 'remote' ? 'active' : ''}`}
          aria-pressed={tab === 'remote'}
          onClick={() => { setTab('remote'); setError(null); setConnectUri(null); }}
        >
          Remote Signer
        </button>
      </div>

      {tab === 'extension' ? (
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
                  <p>
                    Signer app on this same iPhone? Use Option 2 instead — iOS pauses this page
                    while the signer app is open, so its reply to the QR code gets lost.
                  </p>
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

                {!error && <p className="connect-waiting" aria-hidden="true">Waiting for connection...</p>}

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
  );
}
