import type { Funding } from '../types/feed';
import { FIELD_INFO } from '../data/fieldInfo';
import { editFirstFunding } from '../utils/funding';
import { InfoIcon } from './InfoIcon';

interface FundingFieldsProps {
  funding: Funding[] | undefined;
  onUpdate: (funding: Funding[]) => void;
  placeholderUrl?: string;
  placeholderText?: string;
}

export function FundingFields({
  funding,
  onUpdate,
  placeholderUrl = 'https://patreon.com/yourshow',
  placeholderText = 'Support the show!'
}: FundingFieldsProps) {
  // These fields show the first link. The feed's other links stay as they are.
  const currentFunding = funding?.[0] || { url: '', text: '' };

  return (
    <div className="form-grid">
      <div className="form-group">
        <label className="form-label">URL<InfoIcon text={FIELD_INFO.fundingUrl} /></label>
        <input
          type="url"
          className="form-input"
          placeholder={placeholderUrl}
          value={currentFunding.url || ''}
          onChange={e => onUpdate(editFirstFunding(funding, { url: e.target.value }))}
        />
      </div>
      <div className="form-group">
        <label className="form-label">Text<InfoIcon text={FIELD_INFO.fundingText} /></label>
        <input
          type="text"
          className="form-input"
          placeholder={placeholderText}
          maxLength={128}
          value={currentFunding.text || ''}
          onChange={e => onUpdate(editFirstFunding(funding, { text: e.target.value }))}
        />
      </div>
    </div>
  );
}
