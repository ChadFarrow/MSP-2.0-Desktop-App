/**
 * What the beta publisher GUID part says and shows for each result. There is no
 * DOM in these tests: typing and presses are proven in a browser.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PublisherGuidPart } from './PublisherGuidPart';
import type { PublisherFind } from '../../utils/publisherFind';

const URL_A = 'https://label.example.com/feed.xml';
const GUID = '5f3c1c1e-6a3b-4b0e-9a55-1a2b3c4d5e6f';
const OTHER = '917393e3-1b1e-5cef-ace4-edaa54e1f810';
const feed = { feedGuid: GUID, title: 'Label', image: null };

const render = (feedGuid: string, find?: PublisherFind, feedUrl: string | undefined = URL_A) =>
  renderToStaticMarkup(
    <PublisherGuidPart party={{ feedGuid, feedUrl }} find={find} onGuid={() => {}}>SUBMIT</PublisherGuidPart>
  );
const hasField = (html: string) => html.includes('<input');
const hasOffer = (html: string) => html.includes('Use this GUID');

describe('PublisherGuidPart', () => {
  it('needs no field and no submit when Podcast Index confirms the GUID', () => {
    const html = render(GUID.toUpperCase(), { status: 'found', source: 'index', feed });
    expect(html).toContain('✓ Found: Label');
    expect([hasField(html), hasOffer(html), html.includes('SUBMIT')]).toEqual([false, false, false]);
  });

  it('says where the GUID came from when the feed gave it, and keeps the submit', () => {
    const html = render(GUID, { status: 'found', source: 'feed', medium: 'publisher', feed });
    expect(html).toContain('MSP read the GUID from the feed itself');
    expect(html).not.toContain('does not say that it is a publisher feed');
    expect([hasField(html), hasOffer(html), html.includes('SUBMIT')]).toEqual([true, false, true]);
  });

  it('warns when the feed that it read is not a publisher feed', () => {
    expect(render(GUID, { status: 'found', source: 'feed', medium: 'music', feed })).toContain('its medium is &quot;music&quot;');
    expect(render(GUID, { status: 'found', source: 'feed', medium: '', feed })).toContain('its medium is not stated');
  });

  it('offers a different GUID and does not replace the one of the release', () => {
    const html = render(OTHER, { status: 'found', source: 'index', feed });
    expect(html).toContain(`Podcast Index gives another GUID for &quot;Label&quot;: ${GUID}`);
    expect(html).toContain(`value="${OTHER}"`);
    expect(hasOffer(html)).toBe(true);
  });

  it('offers the GUID to an opened release that has none', () => {
    const html = render('', { status: 'found', source: 'index', feed });
    expect(html).toContain('does not have its GUID yet');
    expect(hasOffer(html)).toBe(true);
  });

  it('gives the whole GUID as text too, for a phone where the field cuts it', () => {
    expect(render(OTHER, { status: 'found', source: 'index', feed }))
      .toContain(`<p class="publisher-guid-whole" aria-hidden="true">${OTHER}</p>`);
  });

  it('asks for the GUID when it was not found, and does not when the release has one', () => {
    const missing: PublisherFind = { status: 'missing', reason: 'the feed does not state one' };
    expect(render('', missing)).toContain('Check the address, or type the GUID below');
    expect(render('', missing)).toContain('SUBMIT');
    expect(render(GUID, missing)).toContain('This release keeps the GUID below');
  });

  it('gives the field but no submit when Podcast Index did not answer', () => {
    const html = render('', { status: 'error', error: 'Podcast Index did not answer' });
    expect(html).toContain('Podcast Index did not answer. You can type');
    expect([hasField(html), html.includes('SUBMIT')]).toEqual([true, false]);
  });

  it('names a stated GUID that does not have the right form, and still shows it', () => {
    const html = render('label-1', { status: 'missing', reason: 'x' });
    expect(html).toContain('A GUID has 36 characters');
    expect(html).toContain('value="label-1"');
    expect(html).not.toContain('MSP does not write this one');
  });

  it('shows no field while the feed is looked up or the address is half typed', () => {
    expect(hasField(render('', { status: 'loading' }))).toBe(false);
    expect(hasField(render('', undefined, 'exampl'))).toBe(false);
    expect(hasField(render(GUID, undefined, ''))).toBe(false);
    expect(render(GUID, undefined, '')).toContain(`✓ GUID ${GUID}`);
  });
});
