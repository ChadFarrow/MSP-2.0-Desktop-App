// Only here: the web repo has no DOM tests (its feedFormat.test.ts runs in node too).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '../test/utils';
import { FieldLabel } from '../components/FieldLabel';
import { Section } from '../components/Section';
import { revealFeedField } from './feedFormat';

Element.prototype.scrollIntoView = vi.fn();
afterEach(() => { document.body.innerHTML = ''; });

describe('revealFeedField', () => {
  it('opens the section and lands in the field, not on the help button before it', async () => {
    render(
      <Section title="Album Info" icon="💿" defaultOpen={false}>
        <div id="target">
          <FieldLabel htmlFor="place" info="Help">Location</FieldLabel>
          <input id="place" />
        </div>
      </Section>
    );
    expect(revealFeedField('target')).toBe(true);
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Location' })).toHaveFocus());
    expect(screen.getByRole('button', { name: /Album Info/ })).toHaveAttribute('aria-expanded', 'true');
  });
});
