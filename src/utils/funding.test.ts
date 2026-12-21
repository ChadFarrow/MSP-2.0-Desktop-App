import { describe, it, expect } from 'vitest';
import { editFirstFunding } from './funding';

describe('editFirstFunding', () => {
  const one = { url: 'https://a.example/one', text: 'One' };
  const two = { url: 'https://b.example/two', text: 'Two' };

  it('changes the first link and keeps the others', () => {
    expect(editFirstFunding([one, two], { url: 'https://a.example/new' })).toEqual([{ ...one, url: 'https://a.example/new' }, two]);
    expect(editFirstFunding([one, two], { text: '' })).toEqual([{ ...one, text: '' }, two]);
  });

  it('makes the first link of a feed that has none', () => {
    expect(editFirstFunding(undefined, { text: 'Support' })).toEqual([{ url: '', text: 'Support' }]);
    expect(editFirstFunding([], { url: one.url })).toEqual([{ url: one.url, text: '' }]);
  });
});
