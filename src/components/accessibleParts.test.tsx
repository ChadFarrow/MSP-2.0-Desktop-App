/**
 * The names, roles and states that the shared editor parts give a screen reader.
 * There is no DOM in these tests, so they read the markup; the keys and the focus
 * are proven in a browser (docs/claude/browser-testing.md, "Keyboard and screen reader").
 */
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { FieldLabel } from './FieldLabel';
import { InfoIcon } from './InfoIcon';
import { ListingSelect } from './ListingSelect';
import { LiveStatus } from './LiveStatus';
import { PubDateInput } from './PubDateInput';
import { RecipientsList } from './RecipientsList';
import { Section } from './Section';
import { Toggle } from './Toggle';
import { HelpButton } from './modals/HelpButton';
import { ModalWrapper } from './modals/ModalWrapper';
import { SaveDestinationSelect } from './modals/SaveDestinationSelect';

// RecipientsList reads the signed-in person from here.
vi.mock('../store/nostrStore', () => ({ useNostr: () => ({ state: { user: null } }) }));

const noop = () => {};
const attr = (tag: string, name: string) => new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1];
/** The first tag that has `marker` in it. */
const tagWith = (markup: string, marker: string) => {
  const tag = markup.match(/<[^>]+>/g)?.find(t => t.includes(marker));
  if (!tag) throw new Error(`no tag with ${marker} in ${markup}`);
  return tag;
};

describe('Toggle', () => {
  it('is a switch button with a state and the name of its label', () => {
    const on = html(<Toggle checked onChange={noop} label="Explicit Content" />);
    const button = tagWith(on, '<button');
    expect(attr(button, 'role')).toBe('switch');
    expect(attr(button, 'type')).toBe('button');
    expect(attr(button, 'aria-checked')).toBe('true');
    expect(attr(button, 'aria-labelledby')).toBe(attr(tagWith(on, 'form-label'), 'id'));
    expect(attr(tagWith(html(<Toggle checked={false} onChange={noop} />), '<button'), 'aria-checked')).toBe('false');
  });

  it('gives its name to the help icon beside it', () => {
    const markup = html(<Toggle checked onChange={noop} label="Explicit" labelSuffix={<InfoIcon text="Help" />} />);
    const icon = tagWith(markup, 'info-icon"');
    expect(attr(icon, 'aria-labelledby')).toBe(`${attr(icon, 'id')} ${attr(tagWith(markup, 'form-label'), 'id')}`);
  });
});

describe('FieldLabel', () => {
  it('ties the label to the field and keeps the help button out of it', () => {
    const markup = html(<FieldLabel htmlFor="album-title" info="Help">Album Title</FieldLabel>);
    expect(attr(tagWith(markup, '<label'), 'for')).toBe('album-title');
    const label = markup.slice(markup.indexOf('<label'), markup.indexOf('</label>'));
    expect(label).toContain('Album Title');
    expect(label).not.toContain('<button');
    expect(attr(tagWith(markup, 'info-icon"'), 'aria-labelledby')).toContain(attr(tagWith(markup, '<label'), 'id'));
  });

  it('is no label when it names a group', () => {
    expect(html(<FieldLabel id="roles">Roles</FieldLabel>)).not.toContain('<label');
  });
});

describe('InfoIcon', () => {
  it('is a button that says it opens something, with a status that is there before the text', () => {
    const markup = html(<InfoIcon text="Help" />);
    const button = tagWith(markup, '<button');
    expect(attr(button, 'aria-expanded')).toBe('false');
    expect(attr(button, 'aria-label')).toBeTruthy();
    expect(markup).toContain('role="status"');
    expect(markup).not.toContain('Help');
  });
});

describe('Section', () => {
  it.each([[true, 'true'], [false, 'false']])('has a button in its heading that says whether it is open (%s)', (open, state) => {
    const markup = html(<Section title="Tracks" icon="🎵" defaultOpen={open}>body</Section>);
    expect(markup).toMatch(/<h2><button/);
    const button = tagWith(markup, '<button');
    expect(attr(button, 'aria-expanded')).toBe(state);
    expect(attr(button, 'aria-controls')).toBe(attr(tagWith(markup, 'section-content'), 'id'));
  });

  // revealFeedField() (utils/feedFormat.ts) presses the header to open a section.
  it('keeps the header right before the content', () => {
    expect(html(<Section title="Tracks" icon="🎵">body</Section>)).toMatch(/<div class="section-header">.*<\/div><div id="[^"]*" class="section-content/);
  });
});

describe('LiveStatus', () => {
  it('is in the page while it has no text', () => {
    expect(html(<LiveStatus id="x">{false}</LiveStatus>)).toBe('<div class="live-status" id="x" role="status"></div>');
  });
});

describe('SaveDestinationSelect', () => {
  it('is a closed combobox with the name of its label and the value in it', () => {
    const markup = html(
      <SaveDestinationSelect options={[{ value: 'a', label: 'Local Storage', blurb: 'This browser' }]} value="a" onChange={noop} />
    );
    const trigger = tagWith(markup, 'role="combobox"');
    expect(attr(trigger, 'aria-expanded')).toBe('false');
    expect(attr(trigger, 'aria-haspopup')).toBe('listbox');
    expect(attr(trigger, 'aria-labelledby')).toBe(attr(tagWith(markup, '<span id'), 'id'));
    expect(markup).toContain('Local Storage');
  });
});

describe('fields that take an id for their label', () => {
  it('pass it to the field', () => {
    expect(attr(tagWith(html(<ListingSelect id="l" value={{}} onChange={noop} />), '<select'), 'id')).toBe('l');
    expect(attr(tagWith(html(<PubDateInput id="d" value="" onChange={noop} />), '<input'), 'id')).toBe('d');
  });

  it('are named for each recipient', () => {
    const recipient = { name: 'A', address: 'a@example.com', split: 50, type: 'lnaddress' as const };
    const markup = html(<RecipientsList recipients={[recipient, { ...recipient, name: 'B' }]} onUpdate={noop} onRemove={noop} onAdd={noop} />);
    const ids = [...markup.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    const targets = [...markup.matchAll(/<label for="([^"]+)"/g)].map(m => m[1]);
    expect(targets.length).toBeGreaterThanOrEqual(6);
    for (const target of targets) expect(ids).toContain(target);
    expect(markup).toContain('aria-label="Remove recipient 2"');
  });
});

describe('HelpButton', () => {
  it('is a button with a name', () => {
    expect(attr(tagWith(html(<HelpButton label="Show types" onClick={noop} />), '<button'), 'aria-label')).toBe('Show types');
  });
});

describe('ModalWrapper', () => {
  it('renders nothing while it is closed', () => {
    expect(html(<ModalWrapper isOpen={false} onClose={noop} title="Save">x</ModalWrapper>)).toBe('');
  });
});
