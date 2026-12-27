import { useEffect, useState } from 'react';
import type { UseInfiniteQueryResult } from '@tanstack/react-query';

type List = Pick<
  UseInfiniteQueryResult,
  | 'hasNextPage'
  | 'isError'
  | 'isFetching'
  | 'isFetchingNextPage'
  | 'isRefetchError'
  | 'refetch'
  | 'fetchNextPage'
>;

/**
 * Adds the next part to a list that loads in parts, once what is there is up
 * to date.
 *
 * Asked for while the list is being read again it would cancel that read, and
 * after a failed one it would hide that it failed: either way the rows on the
 * screen would stay as they were, a corrected entry or a finished task among
 * them. So it waits for the read, and after a failed one has it done again
 * first.
 *
 * The wish is state of the page, so leaving the page ends it. Waiting in a loop
 * until the list says that it is idle has no such end: once no page shows it, a
 * list says that it is being read whenever it is asked.
 *
 * To be called next to the query, not further down: a component that is given
 * the list would still see it idle right after the tap.
 *
 * `which` names the list, for a page that can show more than one (a filter): a
 * wish for one of them is none for the next.
 */
export function useNextPart(list: List, which: string) {
  const { hasNextPage, isError, isFetching, isFetchingNextPage, isRefetchError } = list;
  const { refetch, fetchNextPage } = list;
  const [wantedOf, setWantedOf] = useState<string | null>(null);

  useEffect(() => {
    if (wantedOf === null) return;
    // Not for this list, or on its way already.
    const over = wantedOf !== which || isFetchingNextPage;
    if (!over && isFetching) return;
    setWantedOf(null);
    if (!over && !isRefetchError) void fetchNextPage({ cancelRefetch: false });
  }, [wantedOf, which, isFetching, isFetchingNextPage, isRefetchError, fetchNextPage]);

  /** For a button. */
  const loadMore = () => {
    if (isRefetchError) void refetch();
    setWantedOf(which);
  };
  /**
   * For a FlatList. By itself only until something fails: the spinner at the
   * end comes and goes with every try, and each time the end counts as reached
   * again. Without signal this would never stop asking. ListEnd says that there
   * is more.
   */
  const onEndReached = () => {
    if (hasNextPage && !isError) loadMore();
  };
  return { loadMore, onEndReached, waiting: wantedOf === which };
}

export type NextPart = ReturnType<typeof useNextPart>;
