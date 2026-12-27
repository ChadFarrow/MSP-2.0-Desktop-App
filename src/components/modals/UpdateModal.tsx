import { useState } from 'react';
import Markdown from 'react-markdown';
import { ModalWrapper } from './ModalWrapper';
import { LiveStatus } from '../LiveStatus';
import { downloadAndInstallUpdate, cleanReleaseNotes } from '../../utils/updater';
import { openUrl } from '../../utils/openUrl';
import type { UpdateInfo, UpdateProgress } from '../../utils/updater';

const RELEASES_URL = 'https://github.com/ChadFarrow/MSP-2.0-Desktop-App/releases/latest';

const isLinux = navigator.platform.includes('Linux');

interface UpdateModalProps {
  updateInfo: UpdateInfo;
  onClose: () => void;
}

export function UpdateModal({ updateInfo, onClose }: UpdateModalProps) {
  const [isDownloading, setIsDownloading] = useState(false);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleUpdate = async () => {
    setIsDownloading(true);
    setError(null);

    try {
      await downloadAndInstallUpdate((prog) => {
        setProgress(prog);
      });
      // App will relaunch automatically after update
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to install update');
      setIsDownloading(false);
    }
  };

  const getProgressPercent = (): number => {
    if (!progress) return 0;
    if (!progress.total) return 0;
    return Math.round((progress.downloaded / progress.total) * 100);
  };

  const formatBytes = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <ModalWrapper
      isOpen={true}
      onClose={isDownloading ? () => {} : onClose}
      title="Update Available"
      className="update-modal"
      footer={
        <div className="update-modal-footer">
          <LiveStatus>
            {error && (
              <div className="update-error">
                {isLinux ? (
                  <>
                    <p style={{ margin: '0 0 8px 0' }}>
                      ⚠ Auto-update failed. Linux .deb installs require elevated permissions.
                    </p>
                    <p style={{ margin: '0 0 8px 0' }}>
                      Download the <code>.deb</code> from the{' '}
                      <a
                        href="#"
                        onClick={(e) => { e.preventDefault(); openUrl(RELEASES_URL); }}
                        style={{ color: 'inherit', textDecoration: 'underline' }}
                      >
                        releases page
                      </a>
                      {' '}and install manually:
                    </p>
                    <code style={{ fontSize: '0.85em' }}>sudo dpkg -i MSP-Studio_*_amd64.deb</code>
                  </>
                ) : (
                  <>⚠ {error}</>
                )}
              </div>
            )}
          </LiveStatus>
          <div className="update-modal-buttons">
            <button
              className="btn btn-secondary"
              onClick={onClose}
              disabled={isDownloading}
            >
              Later
            </button>
            <button
              className="btn btn-primary"
              onClick={handleUpdate}
              disabled={isDownloading}
            >
              {isDownloading ? 'Updating...' : 'Update Now'}
            </button>
          </div>
        </div>
      }
    >
      <div className="update-modal-content">
        <div className="update-version-info">
          <span className="update-version-current">v{updateInfo.currentVersion}</span>
          <span className="update-version-arrow" aria-hidden="true">-&gt;</span>
          <span className="update-version-new">v{updateInfo.version}</span>
        </div>

        {/* The start is read out; the numbers after it are in the progress bar. */}
        <LiveStatus>
          {isDownloading && <p className="update-progress-text">Downloading the update. The app restarts by itself.</p>}
        </LiveStatus>

        {isDownloading && progress && (
          <div className="update-progress">
            <div
              className="update-progress-bar"
              role="progressbar"
              aria-label="Download of the update"
              aria-valuemin={0}
              aria-valuemax={100}
              // With no total there is no percent: a progress bar with no value says "busy".
              aria-valuenow={progress.total ? getProgressPercent() : undefined}
              aria-valuetext={progress.total ? undefined : `${formatBytes(progress.downloaded)} downloaded`}
            >
              <div
                className="update-progress-fill"
                style={{ width: `${getProgressPercent()}%` }}
              />
            </div>
            <div className="update-progress-text">
              {progress.total
                ? `${formatBytes(progress.downloaded)} / ${formatBytes(progress.total)} (${getProgressPercent()}%)`
                : `${formatBytes(progress.downloaded)} downloaded`}
            </div>
          </div>
        )}

        {updateInfo.body && cleanReleaseNotes(updateInfo.body) && (
          <div className="update-release-notes">
            <h3>Release Notes</h3>
            <div className="update-release-notes-content" role="region" aria-label="Release Notes" tabIndex={0}>
              <Markdown>{cleanReleaseNotes(updateInfo.body)!}</Markdown>
            </div>
          </div>
        )}
      </div>
    </ModalWrapper>
  );
}
