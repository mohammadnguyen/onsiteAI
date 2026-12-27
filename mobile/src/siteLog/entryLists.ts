import type { QueryClient } from '@tanstack/react-query';

/** The entries on one job (src/siteLog/useJobEntries.ts). */
export const jobEntriesKey = (jobId: string) => ['site-log', 'job', jobId] as const;

/** The newest entry of each active job, for the Jobs list. */
export const LATEST_PER_JOB_KEY = ['site-log', 'latest-per-job'] as const;

/**
 * Every list an entry can be in, read again.
 *
 * For whoever saves an entry or puts it on a job: the screens underneath stay
 * mounted, and without this a job would go on showing its entries as they
 * were before.
 */
export function refreshEntryLists(qc: QueryClient): void {
  for (const queryKey of [['site-log', 'mine'], ['site-log', 'job'], LATEST_PER_JOB_KEY]) {
    // A read that left before the change would bring the old rows back, and
    // the second line replaces it only in a list that has rows on the screen.
    void qc.cancelQueries({ queryKey });
    void qc.invalidateQueries({ queryKey });
  }
}

type ListState = { isRefetching: boolean; isRefetchError: boolean; isError: boolean };

/**
 * Add the next part to a list of entries, once what is there is up to date.
 *
 * Asked for while the list is being read again it would cancel that read, and
 * after a failed one it would hide that it failed: either way the rows on the
 * screen would stay as they were, a corrected or withdrawn entry among them.
 * The read that is waited for can itself be replaced by another, so this looks
 * again after each.
 */
export async function loadNextPart(
  list: ListState & {
    refetch: (o: { cancelRefetch: boolean }) => Promise<ListState>;
    fetchNextPage: (o: { cancelRefetch: boolean }) => Promise<unknown>;
  },
): Promise<void> {
  let now: ListState = list;
  while (now.isRefetching || now.isRefetchError) {
    now = await list.refetch({ cancelRefetch: false });
    if (now.isError) return;
  }
  await list.fetchNextPage({ cancelRefetch: false });
}
