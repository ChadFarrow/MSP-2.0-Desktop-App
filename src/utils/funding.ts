import type { Funding } from '../types/feed';

/** The funding links after an edit of the first one, which is the one the editor shows. The others stay. */
export function editFirstFunding(funding: Funding[] | undefined, changed: Partial<Funding>): Funding[] {
  const [first, ...others] = funding ?? [];
  return [{ url: first?.url || '', text: first?.text || '', ...changed }, ...others];
}
