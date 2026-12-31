import { expect, it, vi } from 'vitest';
import { forOpenFeed } from './forOpenFeed';

it('passes on an answer for the open feed, and drops one for a feed that was open before', () => {
  const take = vi.fn();
  const { opened, answer } = forOpenFeed<number>(take);
  opened('a');
  answer(1, 'a');
  opened('b');
  answer(2, 'a');
  answer(3, 'b');
  expect(take.mock.calls).toEqual([[1], [3]]);
});
