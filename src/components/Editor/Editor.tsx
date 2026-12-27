import { useFeed } from '../../store/feedStore';
import { useNostr } from '../../store/nostrStore';
import { LANGUAGES, isVideoMedium } from '../../types/feed';
import { FIELD_INFO } from '../../data/fieldInfo';
import { FieldLabel } from '../FieldLabel';
import { InfoIcon } from '../InfoIcon';
import { ListingSelect } from '../ListingSelect';
import { Section } from '../Section';
import { Toggle } from '../Toggle';
import { RecipientsList } from '../RecipientsList';
import { FundingFields } from '../FundingFields';
import { ArtworkFields } from '../ArtworkFields';
import { PodcastImagesList } from '../PodcastImagesList';
import { LocationFields } from '../LocationFields';
import { CreditsSection } from './CreditsSection';
import { PublisherLookupSection } from './PublisherLookupSection';
import { TracksSection } from './TracksSection';

export function Editor() {
  const { state, dispatch } = useFeed();
  const { state: nostrState } = useNostr();
  // Get the active album based on feedType (album or videoFeed)
  const album = state.feedType === 'video' && state.videoFeed ? state.videoFeed : state.album;

  // Determine if this is a video feed
  const isVideo = isVideoMedium(album.medium);

  return (
    <main className="main-content">
      <div className="editor-panel">
        {/* Album/Video Info Section */}
        <Section title={isVideo ? "Video Info" : "Album Info"} icon={isVideo ? "🎬" : "💿"}>
          <div className="form-grid">
            <div className="form-group">
              <FieldLabel htmlFor="album-author" info={FIELD_INFO.author}>Artist/Band <span className="required" aria-hidden="true">*</span></FieldLabel>
              <input
                id="album-author"
                aria-required="true"
                type="text"
                className="form-input"
                placeholder="Enter artist or band name"
                value={album.author || ''}
                onChange={e => dispatch({ type: 'UPDATE_ALBUM', payload: { author: e.target.value } })}
              />
            </div>
            <div className="form-group">
              <FieldLabel htmlFor="album-title" info={FIELD_INFO.title}>{isVideo ? 'Video Title' : 'Album Title'} <span className="required" aria-hidden="true">*</span></FieldLabel>
              <input
                id="album-title"
                aria-required="true"
                type="text"
                className="form-input"
                placeholder={isVideo ? "Enter video title" : "Enter album title"}
                value={album.title || ''}
                onChange={e => dispatch({ type: 'UPDATE_ALBUM', payload: { title: e.target.value } })}
              />
            </div>
            <div className="form-group">
              <FieldLabel htmlFor="album-link" info={FIELD_INFO.link}>Website</FieldLabel>
              <input
                id="album-link"
                type="url"
                className="form-input"
                placeholder="https://yourband.com"
                value={album.link || ''}
                onChange={e => dispatch({ type: 'UPDATE_ALBUM', payload: { link: e.target.value } })}
              />
            </div>
            <div className="form-group">
              <FieldLabel htmlFor="album-language" info={FIELD_INFO.language}>Language <span className="required" aria-hidden="true">*</span></FieldLabel>
              <select
                id="album-language"
                aria-required="true"
                className="form-select"
                value={album.language || 'en'}
                onChange={e => dispatch({ type: 'UPDATE_ALBUM', payload: { language: e.target.value } })}
              >
                {LANGUAGES.map(lang => (
                  <option key={lang.value} value={lang.value}>{lang.label}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <FieldLabel htmlFor="album-listing" info={FIELD_INFO.listing}>Listing</FieldLabel>
              <ListingSelect id="album-listing" value={album} onChange={flags => dispatch({ type: 'UPDATE_ALBUM', payload: flags })} />
            </div>
            <div className="form-group" style={{ display: 'flex', alignItems: 'center', paddingTop: '28px', marginLeft: '-20px' }}>
              <Toggle
                checked={album.explicit}
                onChange={val => dispatch({ type: 'UPDATE_ALBUM', payload: { explicit: val } })}
                label="Explicit Content"
                labelSuffix={<InfoIcon text={FIELD_INFO.explicit} />}
              />
            </div>
            <div className="form-group full-width">
              <FieldLabel htmlFor="album-description" info={FIELD_INFO.description}>Description <span className="required" aria-hidden="true">*</span></FieldLabel>
              <textarea
                id="album-description"
                aria-required="true"
                className="form-textarea"
                placeholder="Describe your album, band members, recording info, etc."
                value={album.description || ''}
                onChange={e => dispatch({ type: 'UPDATE_ALBUM', payload: { description: e.target.value } })}
              />
            </div>
            {/* <podcast:location>: where the artist is based (creator), and an
                optional place the music is about (subject). Keyed on the
                feed's GUID, which New and an import replace, so search
                results of the last feed do not stay on screen. */}
            <LocationFields
              key={album.podcastGuid}
              locations={album.locations}
              language={album.language}
              onChange={locations => dispatch({ type: 'UPDATE_ALBUM', payload: { locations } })}
            />
            <div className="form-group">
              <FieldLabel htmlFor="album-podcastGuid" info={FIELD_INFO.podcastGuid}>Podcast GUID <span className="required" aria-hidden="true">*</span></FieldLabel>
              <input
                id="album-podcastGuid"
                aria-required="true"
                type="text"
                className="form-input"
                placeholder="Auto-generated UUID"
                value={album.podcastGuid || ''}
                onChange={e => dispatch({ type: 'UPDATE_ALBUM', payload: { podcastGuid: e.target.value } })}
              />
            </div>
            <div className="form-group">
              <FieldLabel htmlFor="album-keywords" info={FIELD_INFO.keywords}>Keywords</FieldLabel>
              <input
                id="album-keywords"
                type="text"
                className="form-input"
                placeholder="rock, indie, guitar, electronic"
                value={album.keywords || ''}
                onChange={e => dispatch({ type: 'UPDATE_ALBUM', payload: { keywords: e.target.value } })}
              />
            </div>
            <div className="form-group">
              <FieldLabel htmlFor="album-ownerName" info={FIELD_INFO.ownerName}>Owner Name</FieldLabel>
              <input
                id="album-ownerName"
                type="text"
                className="form-input"
                placeholder="Your name or band name"
                value={album.ownerName || ''}
                onChange={e => dispatch({ type: 'UPDATE_ALBUM', payload: { ownerName: e.target.value } })}
              />
            </div>
            <div className="form-group">
              <FieldLabel htmlFor="album-ownerEmail" info={FIELD_INFO.ownerEmail}>Owner Email</FieldLabel>
              <input
                id="album-ownerEmail"
                type="email"
                className="form-input"
                placeholder="contact@yourband.com"
                value={album.ownerEmail || ''}
                onChange={e => dispatch({ type: 'UPDATE_ALBUM', payload: { ownerEmail: e.target.value } })}
              />
            </div>
            <div className="form-group">
              <FieldLabel htmlFor="album-artistNpub" info={FIELD_INFO.artistNpub}>Artist npub</FieldLabel>
              <div style={{ display: 'flex', gap: '8px' }}>
                <input
                  id="album-artistNpub"
                  type="text"
                  className="form-input"
                  placeholder="npub1..."
                  value={album.artistNpub || ''}
                  onChange={e => dispatch({ type: 'UPDATE_ALBUM', payload: { artistNpub: e.target.value } })}
                  style={{ flex: 1 }}
                />
                {nostrState.isLoggedIn && nostrState.user?.npub && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => dispatch({ type: 'UPDATE_ALBUM', payload: { artistNpub: nostrState.user!.npub } })}
                    title="Use your logged-in Nostr npub"
                    style={{ padding: '0 12px', fontSize: '0.8rem' }}
                  >
                    use mine
                  </button>
                )}
              </div>
            </div>
          </div>
        </Section>

        {/* Artwork Section */}
        <Section title={isVideo ? "Video Artwork" : "Album Artwork"} icon={isVideo ? "🎬" : "🎨"}>
          <ArtworkFields
            imageUrl={album.imageUrl}
            imageTitle={album.imageTitle}
            imageDescription={album.imageDescription}
            onUpdate={(field, value) => dispatch({ type: 'UPDATE_ALBUM', payload: { [field]: value } })}
            urlLabel={isVideo ? "Video Art URL" : "Album Art URL"}
            urlPlaceholder={isVideo ? "https://example.com/video-art.jpg" : "https://example.com/album-art.jpg"}
            titlePlaceholder={isVideo ? "Video cover description" : "Album cover description"}
            previewAlt={isVideo ? "Video preview" : "Album preview"}
          />
          <PodcastImagesList
            images={album.podcastImages || []}
            onChange={images => dispatch({ type: 'UPDATE_ALBUM', payload: { podcastImages: images } })}
          />
        </Section>

        {/* Credits Section */}
        <CreditsSection persons={album.persons} dispatch={dispatch} />

        {/* Value Block Section */}
        <Section title="Value Block (Lightning)" icon="&#9889;">
          <RecipientsList
            recipients={album.value.recipients}
            onUpdate={(index, recipient) => dispatch({
              type: 'UPDATE_RECIPIENT',
              payload: { index, recipient }
            })}
            onRemove={index => dispatch({ type: 'REMOVE_RECIPIENT', payload: index })}
            onAdd={recipient => dispatch({ type: 'ADD_RECIPIENT', payload: recipient })}
          />
        </Section>

        {/* Funding Section */}
        <Section title="Funding" icon="&#128176;">
          <FundingFields
            funding={album.funding}
            onUpdate={funding => dispatch({ type: 'UPDATE_ALBUM', payload: { funding } })}
          />
        </Section>

        {/* Publisher Section */}
        <PublisherLookupSection publisher={album.publisher} dispatch={dispatch} />

        {/* Tracks/Videos Section */}
        <TracksSection tracks={album.tracks} isVideo={isVideo} dispatch={dispatch} />
      </div>
    </main>
  );
}
