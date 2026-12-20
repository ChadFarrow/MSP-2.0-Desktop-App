import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { PodcastLocation } from '../types/feed';
import { FIELD_INFO } from '../data/fieldInfo';
import {
  CREATOR_REL,
  MAX_LOCATION_TEXT,
  SUBJECT_REL,
  applyPlace,
  locationList,
  mapLink,
  placeQueryProblem,
  searchPlaces,
  withText,
  type PlaceMatch,
} from '../utils/location';
import { InfoIcon } from './InfoIcon';

interface LocationFieldsProps {
  locations: PodcastLocation[] | undefined;
  onChange: (locations: PodcastLocation[]) => void;
  /** The feed's language, so the search names places in it. */
  language: string;
}

const LINK_BUTTON: CSSProperties = {
  background: 'none',
  border: 'none',
  // 36 px high with the text: a finger-size target (WCAG 2.5.8 asks 24 px;
  // the Desktop App's E2E test asks 36 px of the first buttons on the page).
  padding: '8px 0',
  font: 'inherit',
  fontSize: '0.85rem',
  color: 'var(--text-secondary)',
  textDecoration: 'underline',
  cursor: 'pointer',
  display: 'block',
  alignSelf: 'flex-start',
  textAlign: 'left',
};

const NOTE: CSSProperties = { fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '0.5rem' };

// Inline links in a short line of text: padding makes their hit area 24 px high
// without moving the line.
const INLINE_LINK: CSSProperties = { padding: '5px 0' };

const OSM_CREDIT = (
  <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" style={INLINE_LINK}>
    © OpenStreetMap contributors
  </a>
);

const isSubject = (loc: PodcastLocation) => !loc.rel || loc.rel === SUBJECT_REL;

/**
 * <podcast:location> at channel level, as a musician needs it: one "Location"
 * field (rel="creator": where the artist is based or the music was made), and a
 * small link for a second place the music is about (rel="subject", the spec's
 * default). Other imported tags (a second creator, an unknown rel) are not
 * shown but stay in the list, so they round-trip.
 */
export function LocationFields({ locations, onChange, language }: LocationFieldsProps) {
  const list = locationList(locations);
  const creatorIndex = list.findIndex(loc => loc.rel === CREATOR_REL);
  const subjectIndex = list.findIndex(isSubject);
  const [showSubject, setShowSubject] = useState(false);
  const others = list.length - (creatorIndex >= 0 ? 1 : 0) - (subjectIndex >= 0 ? 1 : 0);

  // An empty field is no tag: clearing the text removes it from the list.
  const setAt = (index: number, rel: string) => (next: PodcastLocation | null) => {
    if (index >= 0) {
      onChange(next ? list.map((loc, i) => (i === index ? next : loc)) : list.filter((_, i) => i !== index));
    } else if (next) {
      onChange([...list, next.rel === undefined ? { ...next, rel } : next]);
    }
  };

  return (
    <div id="field-location" className="form-group full-width">
      <PlaceField
        label="Location"
        info={FIELD_INFO.location}
        placeholder="Your city or region, e.g. Essex, UK"
        rel={CREATOR_REL}
        location={creatorIndex >= 0 ? list[creatorIndex] : undefined}
        language={language}
        onChange={setAt(creatorIndex, CREATOR_REL)}
      />
      {subjectIndex >= 0 || showSubject ? (
        <div style={{ marginTop: '1rem' }}>
          <PlaceField
            label="A place this music is about"
            info={FIELD_INFO.locationSubject}
            placeholder="e.g. Graceland, Dublin, Route 66"
            rel={SUBJECT_REL}
            location={subjectIndex >= 0 ? list[subjectIndex] : undefined}
            language={language}
            onChange={setAt(subjectIndex, SUBJECT_REL)}
            onRemove={() => { setShowSubject(false); setAt(subjectIndex, SUBJECT_REL)(null); }}
          />
        </div>
      ) : (
        <button type="button" style={{ ...LINK_BUTTON, marginTop: '0.45rem' }} onClick={() => setShowSubject(true)}>
          + Add a place this music is about
        </button>
      )}
      {others > 0 && (
        <div style={NOTE}>
          This feed has {others} more {others === 1 ? 'place' : 'places'} from its import. MSP keeps {others === 1 ? 'it' : 'them'} in the feed.
        </div>
      )}
    </div>
  );
}

interface PlaceFieldProps {
  label: string;
  info: string;
  placeholder: string;
  rel: string;
  location: PodcastLocation | undefined;
  language: string;
  onChange: (next: PodcastLocation | null) => void;
  onRemove?: () => void;
}

/** The text the search ran for, and what it gave. Shown only while the field still says that text. */
interface Lookup {
  query: string;
  status: 'searching' | 'done' | 'error';
  matches: PlaceMatch[];
  message?: string;
}

function PlaceField({ label, info, placeholder, rel, location, language, onChange, onRemove }: PlaceFieldProps) {
  const text = location?.text ?? '';
  const [lookup, setLookup] = useState<Lookup | null>(null);
  // A bare address picked from the list: it waits for "Use the town only" or "Use this exact address".
  const [pending, setPending] = useState<{ query: string; place: PlaceMatch } | null>(null);
  // The full name of the place just picked, while the location still holds its point.
  const [picked, setPicked] = useState<{ geo: string; label: string } | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  const find = async () => {
    const query = text.trim();
    const problem = placeQueryProblem(query);
    if (problem) {
      setLookup({ query, status: 'error', matches: [], message: problem });
      return;
    }
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setLookup({ query, status: 'searching', matches: [] });
    setPending(null);
    try {
      const matches = await searchPlaces(query, language, controller.signal);
      if (controller.signal.aborted) return;
      setLookup({
        query,
        status: 'done',
        matches,
        message: matches.length === 0 ? `No town or region found for "${query}". Try a city, a region or a country.` : undefined,
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      setLookup({ query, status: 'error', matches: [], message: err instanceof Error ? err.message : 'The place search failed.' });
    }
  };

  const pick = (place: PlaceMatch, townOnly = false) => {
    const next = applyPlace(location ?? { text, rel }, place, townOnly);
    onChange(next);
    const label = townOnly && place.town ? `${place.town.name}, ${place.countryName}` : `${place.label}, ${place.countryName}`;
    setPicked({ geo: next.geo ?? '', label: label.replace(/, $/, '') });
    setLookup(null);
    setPending(null);
  };

  // A bare address is likely a home: ask before its exact point goes in the public feed.
  const choose = (place: PlaceMatch) => {
    if (place.town) setPending({ query: text.trim(), place });
    else pick(place);
  };

  // A lookup belongs to the text it ran for; a new text hides it.
  const current = lookup && lookup.query === text.trim() ? lookup : null;
  const choice = pending && pending.query === text.trim() ? pending.place : null;
  const searching = current?.status === 'searching';
  const onMap = location && (location.geo || location.osm) ? location : null;
  const link = onMap ? mapLink(onMap) : null;
  const pickedLabel = picked && onMap?.geo === picked.geo ? picked.label : null;

  return (
    <>
      <label className="form-label">
        {label}<InfoIcon text={info} />
      </label>
      <div style={{ display: 'flex', gap: '8px' }}>
        <input
          type="text"
          className="form-input"
          placeholder={placeholder}
          maxLength={MAX_LOCATION_TEXT}
          value={text}
          onChange={e => onChange(e.target.value ? withText(location, e.target.value, rel) : null)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (!searching) void find(); } }}
          style={{ flex: 1, minWidth: 0 }}
          aria-label={label}
        />
        <button
          type="button"
          className="btn btn-secondary btn-small"
          title="Find this place on OpenStreetMap"
          aria-label={`Find: ${label}`}
          disabled={searching}
          onClick={() => void find()}
        >
          {searching ? 'Finding…' : 'Find'}
        </button>
      </div>

      {choice?.town && (
        <div style={NOTE} role="status">
          <div style={{ marginBottom: '0.25rem' }}>
            This looks like a house address. The feed is public, so anyone can see it.
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <button type="button" className="btn btn-primary btn-small" onClick={() => pick(choice, true)}>
              Use the town only ({choice.town.name})
            </button>
            <button type="button" className="btn btn-secondary btn-small" onClick={() => pick(choice)}>
              Use this exact address
            </button>
          </div>
          <div style={{ marginTop: '0.35rem' }}>Place search: {OSM_CREDIT}</div>
        </div>
      )}

      {!choice && current && current.status !== 'searching' && (
        <div style={NOTE} role={current.status === 'error' ? 'alert' : 'status'}>
          {current.message && <div>{current.message}</div>}
          {current.matches.length > 0 && (
            <>
              <div style={{ marginBottom: '0.25rem' }}>Pick the place you mean:</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {current.matches.map(place => (
                  <button
                    key={place.osm ?? `${place.label}|${place.geo}`}
                    type="button"
                    className="btn btn-secondary btn-small"
                    style={{ textAlign: 'left', whiteSpace: 'normal', justifyContent: 'flex-start' }}
                    onClick={() => choose(place)}
                  >
                    {place.postcode ? `${place.name} (${place.label.split(',')[0]})` : place.label}
                    {place.countryName && <strong style={{ whiteSpace: 'nowrap' }}>{` — ${place.countryName}`}</strong>}
                  </button>
                ))}
              </div>
            </>
          )}
          {current.status === 'done' && <div style={{ marginTop: '0.35rem' }}>Place search: {OSM_CREDIT}</div>}
        </div>
      )}

      {!current && !choice && onMap && (
        <div style={NOTE}>
          ✓ On the map: {pickedLabel ?? [onMap.text, onMap.country].filter(Boolean).join(' · ')}
          {link && (
            <>
              {' · '}
              <a href={link} target="_blank" rel="noopener noreferrer" style={INLINE_LINK}>View on map</a>
            </>
          )}
          {' · '}{OSM_CREDIT}
        </div>
      )}

      {onRemove && (
        <button type="button" style={{ ...LINK_BUTTON, marginTop: '0.2rem' }} onClick={onRemove}>
          Remove this place
        </button>
      )}
    </>
  );
}
