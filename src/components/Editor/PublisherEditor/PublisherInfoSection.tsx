import type { PublisherFeed } from '../../../types/feed';
import { LANGUAGES } from '../../../types/feed';
import type { FeedAction } from '../../../store/feedStore';
import { FIELD_INFO } from '../../../data/fieldInfo';
import { FieldLabel } from '../../FieldLabel';
import { InfoIcon } from '../../InfoIcon';
import { LocationFields } from '../../LocationFields';
import { ListingSelect } from '../../ListingSelect';
import { Section } from '../../Section';
import { Toggle } from '../../Toggle';

interface PublisherInfoSectionProps {
  publisherFeed: PublisherFeed;
  dispatch: React.Dispatch<FeedAction>;
  /** FeedState.publisherFeedInstance: changes on New and on an import. */
  feedInstance: number;
}

export function PublisherInfoSection({ publisherFeed, dispatch, feedInstance }: PublisherInfoSectionProps) {
  return (
    <Section id="section-publisher-info" title="Publisher Info" icon="&#127970;">
      <div className="form-grid">
        <div className="form-group">
          <FieldLabel htmlFor="publisher-author" info={FIELD_INFO.publisherName}>Artist Name <span className="required" aria-hidden="true">*</span></FieldLabel>
          <input
            id="publisher-author"
            aria-required="true"
            type="text"
            className="form-input"
            placeholder="Enter publisher or label name"
            value={publisherFeed.author || ''}
            onChange={e => dispatch({ type: 'UPDATE_PUBLISHER_FEED', payload: { author: e.target.value } })}
          />
        </div>
        <div className="form-group">
          <FieldLabel htmlFor="publisher-title" info={FIELD_INFO.catalogTitle}>Catalog Title <span className="required" aria-hidden="true">*</span></FieldLabel>
          <input
            id="publisher-title"
            aria-required="true"
            type="text"
            className="form-input"
            placeholder="Enter catalog title"
            value={publisherFeed.title || ''}
            onChange={e => dispatch({ type: 'UPDATE_PUBLISHER_FEED', payload: { title: e.target.value } })}
          />
        </div>
        <div className="form-group">
          <FieldLabel htmlFor="publisher-link" info={FIELD_INFO.link}>Website</FieldLabel>
          <input
            id="publisher-link"
            type="url"
            className="form-input"
            placeholder="https://yourlabel.com"
            value={publisherFeed.link || ''}
            onChange={e => dispatch({ type: 'UPDATE_PUBLISHER_FEED', payload: { link: e.target.value } })}
          />
        </div>
        <div className="form-group">
          <FieldLabel htmlFor="publisher-language" info={FIELD_INFO.language}>Language <span className="required" aria-hidden="true">*</span></FieldLabel>
          <select
            id="publisher-language"
            aria-required="true"
            className="form-select"
            value={publisherFeed.language || 'en'}
            onChange={e => dispatch({ type: 'UPDATE_PUBLISHER_FEED', payload: { language: e.target.value } })}
          >
            {LANGUAGES.map(lang => (
              <option key={lang.value} value={lang.value}>{lang.label}</option>
            ))}
          </select>
        </div>
        <div className="form-group full-width">
          <FieldLabel htmlFor="publisher-description" info={FIELD_INFO.description}>Description <span className="required" aria-hidden="true">*</span></FieldLabel>
          <textarea
            id="publisher-description"
            aria-required="true"
            className="form-textarea"
            placeholder="Describe your label, catalog, or publishing entity..."
            value={publisherFeed.description || ''}
            onChange={e => dispatch({ type: 'UPDATE_PUBLISHER_FEED', payload: { description: e.target.value } })}
          />
        </div>
        {/* <podcast:location>, as in the album editor. Keyed on the feed
            instance, so search results of the last feed do not stay. */}
        <LocationFields
          key={feedInstance}
          locations={publisherFeed.locations}
          language={publisherFeed.language}
          onChange={locations => dispatch({ type: 'UPDATE_PUBLISHER_FEED', payload: { locations } })}
        />
        <div className="form-group">
          <FieldLabel htmlFor="publisher-podcastGuid" info={FIELD_INFO.podcastGuid}>Publisher GUID <span className="required" aria-hidden="true">*</span></FieldLabel>
          <div style={{ display: 'flex', gap: '8px' }}>
            <input
              id="publisher-podcastGuid"
              aria-required="true"
              type="text"
              className="form-input"
              placeholder="Auto-generated UUID"
              value={publisherFeed.podcastGuid || ''}
              onChange={e => dispatch({ type: 'UPDATE_PUBLISHER_FEED', payload: { podcastGuid: e.target.value } })}
              style={{ flex: 1 }}
            />
            <button
              type="button"
              className="btn btn-secondary btn-small"
              title="Generate new GUID"
              onClick={() => {
                if (confirm('Generate a new GUID? This will create a new feed identity. Only do this if you are using this feed as a template for a new publisher feed.')) {
                  dispatch({
                    type: 'UPDATE_PUBLISHER_FEED',
                    payload: {
                      podcastGuid: crypto.randomUUID(),
                      // A new feed must not be uploaded over the old one's file. A feed
                      // that had no GUID is still the same feed.
                      ...(publisherFeed.podcastGuid.trim() ? { sourceFileName: undefined } : {})
                    }
                  });
                }
              }}
            >
              New
            </button>
          </div>
        </div>
        <div className="form-group">
          <Toggle
            checked={publisherFeed.explicit}
            onChange={val => dispatch({ type: 'UPDATE_PUBLISHER_FEED', payload: { explicit: val } })}
            label="Explicit Content"
            labelSuffix={<InfoIcon text={FIELD_INFO.explicit} />}
          />
        </div>
        <div className="form-group">
          <FieldLabel htmlFor="publisher-listing" info={FIELD_INFO.listing}>Listing</FieldLabel>
          <ListingSelect id="publisher-listing" value={publisherFeed} onChange={flags => dispatch({ type: 'UPDATE_PUBLISHER_FEED', payload: flags })} />
        </div>
        <div className="form-group">
          <FieldLabel htmlFor="publisher-keywords" info={FIELD_INFO.keywords}>Keywords</FieldLabel>
          <input
            id="publisher-keywords"
            type="text"
            className="form-input"
            placeholder="label, publisher, music, indie"
            value={publisherFeed.keywords || ''}
            onChange={e => dispatch({ type: 'UPDATE_PUBLISHER_FEED', payload: { keywords: e.target.value } })}
          />
        </div>
        <div className="form-group">
          <FieldLabel htmlFor="publisher-ownerName" info={FIELD_INFO.ownerName}>Owner Name</FieldLabel>
          <input
            id="publisher-ownerName"
            type="text"
            className="form-input"
            placeholder="Your name or company name"
            value={publisherFeed.ownerName || ''}
            onChange={e => dispatch({ type: 'UPDATE_PUBLISHER_FEED', payload: { ownerName: e.target.value } })}
          />
        </div>
        <div className="form-group">
          <FieldLabel htmlFor="publisher-ownerEmail" info={FIELD_INFO.ownerEmail}>Owner Email</FieldLabel>
          <input
            id="publisher-ownerEmail"
            type="email"
            className="form-input"
            placeholder="contact@yourlabel.com"
            value={publisherFeed.ownerEmail || ''}
            onChange={e => dispatch({ type: 'UPDATE_PUBLISHER_FEED', payload: { ownerEmail: e.target.value } })}
          />
        </div>
      </div>
    </Section>
  );
}
