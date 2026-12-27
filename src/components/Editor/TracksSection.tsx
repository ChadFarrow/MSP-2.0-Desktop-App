import { useState, useMemo } from 'react';
import type { Track } from '../../types/feed';
import type { FeedAction } from '../../store/feedStore';
import { useExperimental } from '../../store/experimentalStore';
import { createEmptyTrack, TRANSCRIPT_TYPES, DEFAULT_TRANSCRIPT_TYPE } from '../../types/feed';
import { trackOrderIssue } from '../../utils/trackOrder';
import { FIELD_INFO } from '../../data/fieldInfo';
import { detectAddressType } from '../../utils/addressUtils';
import { getMediaDuration, secondsToHHMMSS, formatDuration, getAudioMimeType, measureMediaSize, resolveMediaSize, hhmmssToSeconds } from '../../utils/audioUtils';
import { getVideoMimeType } from '../../utils/videoUtils';
import { isNaddrString, resolveNostrVideo } from '../../utils/nostrVideoConverter';
import { BetaTag } from '../BetaTag';
import { FieldLabel } from '../FieldLabel';
import { InfoIcon } from '../InfoIcon';
import { LiveStatus } from '../LiveStatus';
import { Section } from '../Section';
import { Toggle } from '../Toggle';
import { AddRecipientSelect } from '../AddRecipientSelect';
import { PodcastImagesList } from '../PodcastImagesList';
import { PubDateInput } from '../PubDateInput';
import { AlternateEnclosuresList } from '../AlternateEnclosuresList';
import { LargerImageOffer } from '../LargerImageOffer';
import { EnclosureSizeNote } from './EnclosureSizeNote';
import './TrackHeader.css';

const WEB_URL_RE = /^https?:\/\//i;

interface TracksSectionProps {
  tracks: Track[];
  isVideo: boolean;
  dispatch: React.Dispatch<FeedAction>;
}

export function TracksSection({ tracks, isVideo, dispatch }: TracksSectionProps) {
  // An imported feed can be out of order (track numbers for music, pub dates for video);
  // offer a one-click repair rather than rewriting an import behind the user's back.
  const medium = isVideo ? 'video' : 'music';
  const orderIssue = useMemo(() => trackOrderIssue(tracks, medium), [tracks, medium]);
  const { showBeta } = useExperimental();

  const [collapsedTracks, setCollapsedTracks] = useState<Record<string, boolean>>({});
  const [resolvingNaddr, setResolvingNaddr] = useState<Record<number, boolean>>({});
  const [naddrError, setNaddrError] = useState<Record<number, string>>({});

  // Reads a track's file and reports what it found by track id and URL, because
  // the user can reorder or edit while it runs. The size falls back to a marked
  // guess, from `duration` when the file's own can't be read.
  const measureFile = async (trackId: string, url: string, { duration, readDuration, readSize }: {
    duration: string | undefined;
    readDuration: boolean;
    readSize: boolean;
  }) => {
    let seconds = hhmmssToSeconds(duration);
    if (readDuration) {
      // The Media API works for both audio and video, and needs no CORS
      const found = await getMediaDuration(url);
      if (found !== null) {
        seconds = found;
        dispatch({ type: 'SET_TRACK_MEASURED', payload: { trackId, url, duration: secondsToHHMMSS(found) } });
      }
    }
    if (readSize) {
      const size = await resolveMediaSize(url, seconds);
      dispatch({ type: 'SET_TRACK_MEASURED', payload: { trackId, url, size } });
    }
  };

  // "Check again" on a guessed size. True when the file could be read this time.
  const checkSize = async (trackId: string): Promise<boolean> => {
    const url = tracks.find(track => track.id === trackId)?.enclosureUrl;
    const bytes = url ? await measureMediaSize(url) : null;
    if (!url || bytes === null) return false;
    dispatch({ type: 'SET_TRACK_MEASURED', payload: { trackId, url, size: { bytes, guess: false } } });
    return true;
  };

  const setEnclosureUrl = (track: Track, url: string) => dispatch({
    type: 'SET_TRACK_ENCLOSURE_URL',
    payload: { trackId: track.id, url, enclosureType: isVideo ? getVideoMimeType(url) : getAudioMimeType(url) }
  });

  const toggleTrackCollapse = (trackId: string) => {
    setCollapsedTracks(prev => ({
      ...prev,
      [trackId]: !prev[trackId]
    }));
  };

  const allTracksCollapsed = tracks.length > 0 && tracks.every(t => collapsedTracks[t.id]);

  const toggleAllTracks = () => {
    if (allTracksCollapsed) {
      setCollapsedTracks({});
    } else {
      const allCollapsed: Record<string, boolean> = {};
      tracks.forEach(t => { allCollapsed[t.id] = true; });
      setCollapsedTracks(allCollapsed);
    }
  };

  return (
    <Section title={isVideo ? "Videos" : "Tracks"} icon={isVideo ? "🎬" : "🎵"}>
      {orderIssue && (
        <div className="track-order-warning">
          <span>
            {orderIssue === 'reversed'
              ? `These ${isVideo ? 'videos' : 'tracks'} look like they're in reverse order — ${isVideo ? 'video' : 'track'} 1 is at the bottom.`
              : orderIssue === 'numbers'
                ? "Track numbers don't match this order, so apps may play these tracks out of order."
                : `Pub dates don't match this order, so apps may play these ${isVideo ? 'videos' : 'tracks'} out of order.`}
          </span>
          <button
            className="btn btn-warning"
            onClick={() => dispatch({ type: 'FIX_TRACK_ORDER' })}
            style={{ fontSize: '0.875rem', padding: '4px 12px', whiteSpace: 'nowrap' }}
          >
            {orderIssue === 'reversed' ? 'Reverse order' : orderIssue === 'numbers' ? 'Fix track numbers' : 'Fix pub dates'}
          </button>
        </div>
      )}
      {tracks.length > 0 && (
        <div style={{ marginBottom: '12px', textAlign: 'right' }}>
          <button
            className="btn btn-secondary"
            onClick={toggleAllTracks}
            style={{ fontSize: '0.875rem', padding: '4px 12px' }}
          >
            {allTracksCollapsed ? 'Expand All' : 'Collapse All'}
          </button>
        </div>
      )}
      <div className="track-list">
        {tracks.map((track, index) => (
          <div
            key={track.id}
            className="repeatable-item"
            role="group"
            aria-label={`${isVideo ? 'Video' : 'Track'} ${index + 1}`}
            style={{ flexDirection: 'column' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', width: '100%' }}>
              <button
                type="button"
                className="track-header"
                aria-expanded={!collapsedTracks[track.id]}
                onClick={() => toggleTrackCollapse(track.id)}
              >
                <span className="track-number">{track.trackNumber}</span>
                <span style={{ flex: 1, fontWeight: 500 }}>{track.title || (isVideo ? 'Untitled Video' : 'Untitled Track')}</span>
                {track.duration && track.duration !== '00:00:00' && (
                  <span style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>{track.duration}</span>
                )}
                <span style={{ color: 'var(--text-secondary)' }} aria-hidden="true">
                  {collapsedTracks[track.id] ? '▶' : '▼'}
                </span>
              </button>
              <button
                className="btn btn-icon btn-danger"
                aria-label={`Remove ${isVideo ? 'video' : 'track'} ${index + 1}`}
                onClick={() => dispatch({ type: 'REMOVE_TRACK', payload: index })}
              >
                &#10005;
              </button>
            </div>
            {!collapsedTracks[track.id] && (
            <div className="form-grid" style={{ marginTop: '12px' }}>
              <div className="form-group">
                <FieldLabel htmlFor={`track-${index}-title`} info={FIELD_INFO.trackTitle}>{isVideo ? 'Video Title' : 'Track Title'} <span className="required" aria-hidden="true">*</span></FieldLabel>
                <input
                  id={`track-${index}-title`}
                  aria-required="true"
                  type="text"
                  className="form-input"
                  placeholder={isVideo ? "Enter video title" : "Enter track title"}
                  value={track.title || ''}
                  onChange={e => dispatch({
                    type: 'UPDATE_TRACK',
                    payload: { index, track: { title: e.target.value } }
                  })}
                />
              </div>
              <div className="form-group">
                <FieldLabel htmlFor={`track-${index}-enclosureUrl`} info={FIELD_INFO.enclosureUrl}>{isVideo ? 'Video URL' : 'MP3 URL'} <span className="required" aria-hidden="true">*</span></FieldLabel>
                <input
                  id={`track-${index}-enclosureUrl`}
                  aria-required="true"
                  aria-describedby={`track-${index}-enclosureUrl-status`}
                  type="url"
                  className="form-input"
                  placeholder={isVideo ? "https://example.com/video.mp4" : "https://example.com/track.mp3"}
                  value={track.enclosureUrl || ''}
                  onChange={e => setEnclosureUrl(track, e.target.value)}
                  onPaste={async e => {
                    const pastedText = e.clipboardData.getData('text').trim();
                    if (isVideo && isNaddrString(pastedText)) {
                      e.preventDefault();
                      setResolvingNaddr(prev => ({ ...prev, [index]: true }));
                      setNaddrError(prev => { const next = { ...prev }; delete next[index]; return next; });
                      try {
                        const videoData = await resolveNostrVideo(pastedText);
                        if (videoData) {
                          const { url, mimeType, duration } = videoData;
                          dispatch({
                            type: 'SET_TRACK_ENCLOSURE_URL',
                            payload: { trackId: track.id, url, enclosureType: mimeType, duration }
                          });
                          await measureFile(track.id, url, { duration, readDuration: false, readSize: true });
                        }
                      } catch (err) {
                        const msg = err instanceof Error ? err.message : 'Failed to resolve Nostr video';
                        setNaddrError(prev => ({ ...prev, [index]: msg }));
                      } finally {
                        setResolvingNaddr(prev => ({ ...prev, [index]: false }));
                      }
                      return;
                    }
                    const url = pastedText;
                    if (WEB_URL_RE.test(url)) {
                      e.preventDefault();
                      const isNewUrl = url !== track.enclosureUrl;
                      setEnclosureUrl(track, url);
                      void measureFile(track.id, url, {
                        duration: track.duration,
                        readDuration: isNewUrl || !track.duration,
                        readSize: isNewUrl || !track.enclosureLength
                      });
                    }
                  }}
                  onBlur={e => {
                    const url = e.target.value;
                    if (!WEB_URL_RE.test(url.trim())) return;
                    void measureFile(track.id, url, {
                      duration: track.duration,
                      // Typed over another file's URL: its duration is not this file's.
                      readDuration: !track.duration || !!track.originalEnclosure,
                      readSize: !track.enclosureLength
                    });
                  }}
                />
                <LiveStatus id={`track-${index}-enclosureUrl-status`}>
                  {isVideo && resolvingNaddr[index] && (
                    <div style={{ color: 'var(--text-secondary)', fontSize: '0.85em', marginTop: '4px' }}>
                      Resolving Nostr video...
                    </div>
                  )}
                  {isVideo && naddrError[index] && (
                    <div style={{ color: 'var(--error)', fontSize: '0.85em', marginTop: '4px' }}>
                      ⚠ {naddrError[index]}
                    </div>
                  )}
                  {isVideo && !resolvingNaddr[index] && !track.enclosureUrl && (
                    <div style={{ color: 'var(--text-secondary)', fontSize: '0.8em', marginTop: '4px', opacity: 0.7 }}>
                      Tip: Paste a Nostr naddr to auto-fill video details
                    </div>
                  )}
                </LiveStatus>
                <EnclosureSizeNote
                  track={track}
                  label={`${isVideo ? 'Video' : 'Track'} ${index + 1}`}
                  onCheck={() => checkSize(track.id)}
                />
                {track.enclosureUrl && (
                  isVideo ? (
                    <video
                      src={track.enclosureUrl}
                      controls
                      aria-label={`Play ${isVideo ? 'video' : 'track'} ${index + 1}: ${track.title || 'untitled'}`}
                      style={{ width: '100%', marginTop: '8px', maxHeight: '300px' }}
                      onError={e => (e.target as HTMLVideoElement).style.display = 'none'}
                    />
                  ) : (
                    <audio
                      src={track.enclosureUrl}
                      controls
                      aria-label={`Play ${isVideo ? 'video' : 'track'} ${index + 1}: ${track.title || 'untitled'}`}
                      style={{ width: '100%', marginTop: '8px' }}
                      onError={e => (e.target as HTMLAudioElement).style.display = 'none'}
                    />
                  )
                )}
              </div>
              <div className="form-group">
                <FieldLabel htmlFor={`track-${index}-duration`} info={FIELD_INFO.trackDuration}>Duration (HH:MM:SS) <span className="required" aria-hidden="true">*</span></FieldLabel>
                <input
                  id={`track-${index}-duration`}
                  aria-required="true"
                  type="text"
                  className="form-input"
                  placeholder="00:00:00"
                  value={track.duration || ''}
                  onChange={e => dispatch({
                    type: 'UPDATE_TRACK',
                    payload: { index, track: { duration: e.target.value } }
                  })}
                  onBlur={e => dispatch({
                    type: 'UPDATE_TRACK',
                    payload: { index, track: { duration: formatDuration(e.target.value) } }
                  })}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      dispatch({
                        type: 'UPDATE_TRACK',
                        payload: { index, track: { duration: formatDuration((e.target as HTMLInputElement).value) } }
                      });
                    }
                  }}
                />
              </div>
              <div className="form-group">
                <FieldLabel htmlFor={`track-${index}-pubDate`} info={isVideo ? FIELD_INFO.videoPubDate : FIELD_INFO.trackPubDate}>Pub Date</FieldLabel>
                <PubDateInput
                  id={`track-${index}-pubDate`}
                  value={track.pubDate}
                  onChange={pubDate => dispatch({ type: 'UPDATE_TRACK', payload: { index, track: { pubDate } } })}
                />
              </div>
              <div className="form-group">
                <FieldLabel htmlFor={`track-${index}-episode`} info={isVideo ? FIELD_INFO.videoEpisode : FIELD_INFO.trackEpisode}>{isVideo ? 'Video #' : 'Track #'} (Episode)</FieldLabel>
                <input
                  id={`track-${index}-episode`}
                  type="number"
                  className="form-input"
                  placeholder={String(track.trackNumber)}
                  min="1"
                  value={track.episode ?? ''}
                  onChange={e => {
                    // The reducer moves the track to its place: by number for music, by position for video.
                    const episode = e.target.value ? parseInt(e.target.value) : undefined;
                    dispatch({ type: 'SET_TRACK_NUMBER', payload: { index, episode: Number.isFinite(episode) ? episode : undefined } });
                  }}
                />
              </div>
              <div className="form-group full-width">
                <div className="track-preview-container" style={{ display: 'flex', gap: '16px', alignItems: 'flex-start' }}>
                  {/* Left column: Description */}
                  <div className="track-description" style={{ flex: 1, minWidth: 0 }}>
                    <FieldLabel htmlFor={`track-${index}-description`} info={FIELD_INFO.trackDescription}>Description</FieldLabel>
                    <textarea
                      id={`track-${index}-description`}
                      className="form-textarea"
                      placeholder="Track description or notes"
                      value={track.description || ''}
                      onChange={e => dispatch({
                        type: 'UPDATE_TRACK',
                        payload: { index, track: { description: e.target.value } }
                      })}
                    />
                  </div>
                  {/* Right column: Thumbnail preview (from Track Art URL) */}
                  <div className="track-thumbnail-preview" style={{
                    width: '140px',
                    flexShrink: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: '8px'
                  }}>
                    <div style={{
                      width: '100%',
                      ...(!isVideo && { aspectRatio: '1' }),
                      borderRadius: '8px',
                      overflow: 'hidden',
                      background: 'var(--bg-tertiary)',
                      border: '1px solid var(--border-color)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      ...(isVideo && !track.trackArtUrl && { aspectRatio: '16 / 9' })
                    }}>
                      {track.trackArtUrl ? (
                        <img
                          src={track.trackArtUrl}
                          alt={`${isVideo ? 'Thumbnail' : 'Art'} of ${track.title || (isVideo ? 'this video' : 'this track')}`}
                          style={{ width: '100%', display: 'block' }}
                          onError={(e) => {
                            (e.target as HTMLImageElement).style.display = 'none';
                          }}
                          onLoad={(e) => {
                            (e.target as HTMLImageElement).style.display = 'block';
                          }}
                        />
                      ) : (
                        <span style={{ fontSize: '48px', color: 'var(--text-muted)' }}>
                          {isVideo ? '\u25B6' : '\u266B'}
                        </span>
                      )}
                    </div>
                    <span style={{ fontSize: '12px', color: 'var(--text-muted)', textAlign: 'center', width: '100%' }}>
                      {track.trackArtUrl ? (isVideo ? 'Thumbnail' : 'Track art') : (isVideo ? 'No thumbnail' : 'No track art')}
                    </span>
                  </div>
                </div>
              </div>
              <div className="form-group">
                <FieldLabel htmlFor={`track-${index}-artUrl`} info={FIELD_INFO.trackArtUrl}>{isVideo ? 'Thumbnail URL' : 'Track Art URL'}</FieldLabel>
                <input
                  id={`track-${index}-artUrl`}
                  type="url"
                  className="form-input"
                  placeholder={isVideo ? "Override cover art for this video" : "Override album art for this track"}
                  value={track.trackArtUrl || ''}
                  onChange={e => dispatch({
                    type: 'UPDATE_TRACK',
                    payload: { index, track: { trackArtUrl: e.target.value } }
                  })}
                />
                <LargerImageOffer
                  url={track.trackArtUrl}
                  label={`${isVideo ? 'Video' : 'Track'} ${index + 1}`}
                  onUse={trackArtUrl => dispatch({ type: 'UPDATE_TRACK', payload: { index, track: { trackArtUrl } } })}
                />
              </div>
              <PodcastImagesList
                label="Additional Track Images"
                images={track.podcastImages || []}
                onChange={images => dispatch({ type: 'UPDATE_TRACK', payload: { index, track: { podcastImages: images } } })}
              />
              <div className="form-group">
                <FieldLabel htmlFor={`track-${index}-transcriptUrl`} info={FIELD_INFO.transcriptUrl}>Lyrics URL</FieldLabel>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <input
                    id={`track-${index}-transcriptUrl`}
                    type="url"
                    className="form-input"
                    style={{ flex: '1 1 240px', minWidth: 0 }}
                    placeholder="https://example.com/lyrics.srt"
                    value={track.transcriptUrl || ''}
                    onChange={e => dispatch({
                      type: 'UPDATE_TRACK',
                      payload: { index, track: { transcriptUrl: e.target.value } }
                    })}
                  />
                  <select
                    className="form-select"
                    style={{ flex: '0 0 auto', minWidth: '170px' }}
                    aria-label="Lyrics file type"
                    value={track.transcriptType || DEFAULT_TRANSCRIPT_TYPE}
                    onChange={e => dispatch({
                      type: 'UPDATE_TRACK',
                      payload: { index, track: { transcriptType: e.target.value } }
                    })}
                  >
                    {TRANSCRIPT_TYPES.map(t => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                    {/* An imported feed may carry a type outside the spec list
                        (MSP itself wrote application/srt for a long time). Show
                        it rather than silently snapping the value to SubRip. */}
                    {track.transcriptType &&
                      !TRANSCRIPT_TYPES.some(t => t.value === track.transcriptType) && (
                      <option value={track.transcriptType}>{track.transcriptType}</option>
                    )}
                  </select>
                </div>
              </div>
              {/* Audio versions on album tracks first; video feeds come later.
                  isVideo is isVideoMedium(album.medium), the same test as
                  editsAlternateVersions(), which the Feed check uses. Adding is
                  a beta feature; versions a track already has always show —
                  web's showsAlternateVersions(), which takes the album. */}
              {!isVideo && (showBeta || (track.alternateEnclosures?.length ?? 0) > 0) && (
                <AlternateEnclosuresList
                  canAdd={showBeta}
                  enclosures={track.alternateEnclosures || []}
                  onChange={alternateEnclosures => dispatch({
                    type: 'UPDATE_TRACK',
                    payload: { index, track: { alternateEnclosures: alternateEnclosures.length > 0 ? alternateEnclosures : undefined } }
                  })}
                  onMeasured={(versionId, url, field, value) => dispatch({
                    type: 'SET_ALTERNATE_ENCLOSURE_MEASURED',
                    payload: { trackId: track.id, versionId, url, field, value }
                  })}
                />
              )}
              <div className="form-group">
                <Toggle
                  checked={track.explicit}
                  onChange={val => dispatch({
                    type: 'UPDATE_TRACK',
                    payload: { index, track: { explicit: val } }
                  })}
                  label="Explicit"
                  labelSuffix={<InfoIcon text={FIELD_INFO.trackExplicit} />}
                />
              </div>
              {/* Shown when the feed already has a recommendation, so turning the
                  beta toggle off can never hide one that will be written. */}
              {(showBeta || track.pinned) && (
                <div className="form-group beta-field">
                  <Toggle
                    checked={!!track.pinned}
                    onChange={val => dispatch({
                      type: 'UPDATE_TRACK',
                      payload: { index, track: { pinned: val } }
                    })}
                    label={<>Recommended first listen <BetaTag /></>}
                    labelSuffix={<InfoIcon text={FIELD_INFO.trackPinned} />}
                  />
                </div>
              )}
              <div className="form-group">
                <Toggle
                  checked={track.overrideValue}
                  onChange={val => dispatch({
                    type: 'UPDATE_TRACK',
                    payload: { index, track: { overrideValue: val } }
                  })}
                  label="Override Value Split"
                  labelSuffix={<InfoIcon text={FIELD_INFO.overrideValue} />}
                />
              </div>
            </div>
            )}

            {/* Track-specific Value Block */}
            {track.overrideValue && !collapsedTracks[track.id] && (
              <div style={{ marginTop: '12px', padding: '12px', background: 'var(--bg-primary)', borderRadius: '8px' }}>
                <h3 style={{ marginBottom: '12px', color: 'var(--text-secondary)', fontSize: '0.83em' }}>Track Value Recipients</h3>
                <div className="repeatable-list">
                  {(track.value?.recipients || []).map((recipient, rIndex) => (
                    <div key={rIndex} className="repeatable-item" role="group" aria-label={`Recipient ${rIndex + 1}`}>
                      <div className="repeatable-item-content">
                        <div className="form-grid">
                          <div className="form-group">
                            <FieldLabel htmlFor={`track-${index}-recipient-${rIndex}-name`} info={FIELD_INFO.recipientName}>Name</FieldLabel>
                            <input
                              id={`track-${index}-recipient-${rIndex}-name`}
                              type="text"
                              className="form-input"
                              placeholder="Recipient name"
                              value={recipient.name || ''}
                              onChange={e => {
                                const newRecipients = [...(track.value?.recipients || [])];
                                newRecipients[rIndex] = { ...recipient, name: e.target.value };
                                dispatch({
                                  type: 'UPDATE_TRACK',
                                  payload: { index, track: { value: { type: 'lightning', method: 'keysend', recipients: newRecipients } } }
                                });
                              }}
                            />
                          </div>
                          <div className="form-group">
                            <FieldLabel htmlFor={`track-${index}-recipient-${rIndex}-address`} info={FIELD_INFO.recipientAddress}>Address</FieldLabel>
                            <input
                              id={`track-${index}-recipient-${rIndex}-address`}
                              type="text"
                              className="form-input"
                              placeholder="Node pubkey or LN address"
                              value={recipient.address || ''}
                              onChange={e => {
                                const address = e.target.value;
                                const detectedType = detectAddressType(address);
                                const newRecipients = [...(track.value?.recipients || [])];
                                newRecipients[rIndex] = { ...recipient, address, type: detectedType };
                                dispatch({
                                  type: 'UPDATE_TRACK',
                                  payload: { index, track: { value: { type: 'lightning', method: 'keysend', recipients: newRecipients } } }
                                });
                              }}
                            />
                          </div>
                          <div className="form-group">
                            <FieldLabel htmlFor={`track-${index}-recipient-${rIndex}-split`} info={FIELD_INFO.recipientSplit}>Split %</FieldLabel>
                            <input
                              id={`track-${index}-recipient-${rIndex}-split`}
                              type="number"
                              className="form-input"
                              placeholder="50"
                              min="0"
                              max="100"
                              value={recipient.split ?? 0}
                              onChange={e => {
                                const newRecipients = [...(track.value?.recipients || [])];
                                newRecipients[rIndex] = { ...recipient, split: parseInt(e.target.value) || 0 };
                                dispatch({
                                  type: 'UPDATE_TRACK',
                                  payload: { index, track: { value: { type: 'lightning', method: 'keysend', recipients: newRecipients } } }
                                });
                              }}
                            />
                          </div>
                        </div>
                      </div>
                      <div className="repeatable-item-actions">
                        <button
                          className="btn btn-icon btn-danger"
                          aria-label={`Remove recipient ${rIndex + 1}`}
                          onClick={() => {
                            const newRecipients = [...(track.value?.recipients || [])];
                            newRecipients.splice(rIndex, 1);
                            dispatch({
                              type: 'UPDATE_TRACK',
                              payload: { index, track: { value: { type: 'lightning', method: 'keysend', recipients: newRecipients } } }
                            });
                          }}
                        >
                          &#10005;
                        </button>
                      </div>
                    </div>
                  ))}
                  <AddRecipientSelect onAdd={recipient => {
                    const newRecipients = [...(track.value?.recipients || []), recipient];
                    dispatch({ type: 'UPDATE_TRACK', payload: { index, track: { value: { type: 'lightning', method: 'keysend', recipients: newRecipients } } } });
                  }} />
                </div>
              </div>
            )}
          </div>
        ))}
        <button className="add-item-btn" onClick={() => {
          dispatch({ type: 'ADD_TRACK', payload: createEmptyTrack(tracks.length + 1, isVideo ? 'video/mp4' : 'audio/mpeg') });
        }}>
          + Add {isVideo ? 'Video' : 'Track'}
        </button>
      </div>
    </Section>
  );
}
