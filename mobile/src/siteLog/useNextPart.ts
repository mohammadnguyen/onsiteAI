import { useEffect, useState } from 'react';
import type { UseInfiniteQueryResult } from '@tanstack/react-query';

type List = Pick<
  UseInfiniteQueryResult,
  'isFetching' | 'isRefetchError' | 'refetch' | 'fetchNextPage'
>;

/**
 * Adds the next part to a list of entries, once what is there is up to date.
 *
 * Asked for while the list is being read again it would cancel that read, and
 * after a failed one it would hide that it failed: either way the rows on the
 * screen would stay as they were, a corrected or withdrawn entry among them.
 * So it waits for the read, and after a failed one has it done again first.
 *
 * The wish is state of the page, so leaving the page ends it. Waiting in a loop
 * until the list says that it is idle has no such end: once no page shows it, a
 * list says that it is being read whenever it is asked.
 *
 * To be called next to the query, not further down: a component that is given
 * the list would still see it idle right after the tap.
 */
export function useNextPart(list: List): () => void {
  const { isFetching, isRefetchError, refetch, fetchNextPage } = list;
  const [wanted, setWanted] = useState(false);
  useEffect(() => {
    if (!wanted || isFetching) return;
    setWanted(false);
    if (!isRefetchError) void fetchNextPage({ cancelRefetch: false });
  }, [wanted, isFetching, isRefetchError, fetchNextPage]);
  return () => {
    if (isRefetchError) void refetch();
    setWanted(true);
  };
}
