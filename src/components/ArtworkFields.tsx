import { useId } from 'react';
import { FIELD_INFO } from '../data/fieldInfo';
import { FieldLabel } from './FieldLabel';
import { LargerImageOffer } from './LargerImageOffer';

interface ArtworkFieldsProps {
  imageUrl: string | undefined;
  imageTitle: string | undefined;
  imageDescription: string | undefined;
  onUpdate: (field: 'imageUrl' | 'imageTitle' | 'imageDescription', value: string) => void;
  urlLabel?: string;
  urlInfo?: string;
  urlPlaceholder?: string;
  titlePlaceholder?: string;
  previewAlt?: string;
}

export function ArtworkFields({
  imageUrl,
  imageTitle,
  imageDescription,
  onUpdate,
  urlLabel = 'Image URL',
  urlInfo = FIELD_INFO.imageUrl,
  urlPlaceholder = 'https://example.com/image.jpg',
  titlePlaceholder = 'Image description',
  previewAlt = 'Image preview'
}: ArtworkFieldsProps) {
  const id = useId();
  return (
    <div className="form-grid">
      <div className="form-group">
        <FieldLabel htmlFor={`${id}-imageUrl`} info={urlInfo}>{urlLabel} <span className="required" aria-hidden="true">*</span></FieldLabel>
        <input
          id={`${id}-imageUrl`}
          aria-required="true"
          type="url"
          className="form-input"
          placeholder={urlPlaceholder}
          value={imageUrl || ''}
          onChange={e => onUpdate('imageUrl', e.target.value)}
        />
        <LargerImageOffer url={imageUrl} label={urlLabel.replace(/ URL$/, '')} onUse={url => onUpdate('imageUrl', url)} />
      </div>
      <div className="form-group">
        <FieldLabel htmlFor={`${id}-imageTitle`} info={FIELD_INFO.imageTitle}>Image Title</FieldLabel>
        <input
          id={`${id}-imageTitle`}
          type="text"
          className="form-input"
          placeholder={titlePlaceholder}
          value={imageTitle || ''}
          onChange={e => onUpdate('imageTitle', e.target.value)}
        />
      </div>
      <div className="form-group">
        <FieldLabel htmlFor={`${id}-imageDescription`} info={FIELD_INFO.imageDescription}>Image Description</FieldLabel>
        <input
          id={`${id}-imageDescription`}
          type="text"
          className="form-input"
          placeholder="Optional description"
          value={imageDescription || ''}
          onChange={e => onUpdate('imageDescription', e.target.value)}
        />
      </div>
      {imageUrl && (
        <div className="form-group full-width">
          <img
            src={imageUrl}
            alt={previewAlt}
            style={{ maxWidth: '200px', borderRadius: '8px', border: '1px solid var(--border-color)' }}
            onError={e => (e.target as HTMLImageElement).style.display = 'none'}
          />
        </div>
      )}
    </div>
  );
}
