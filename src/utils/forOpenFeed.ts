/** Passes on an answer about a feed only while that feed is the open one: it can come after another was opened. */
export function forOpenFeed<T>(take: (answer: T) => void) {
  let open: string | undefined;
  return {
    opened(feedGuid: string | undefined) {
      open = feedGuid;
    },
    answer(value: T, feedGuid: string) {
      if (feedGuid === open) take(value);
    }
  };
}
