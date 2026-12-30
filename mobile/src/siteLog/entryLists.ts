import type { QueryClient } from '@tanstack/react-query';

/** The entries on one job (src/siteLog/useJobEntries.ts). */
export const jobEntriesKey = (jobId: string) => ['site-log', 'job', jobId] as const;

/** The newest entry of each active job, for the Jobs list. */
export const LATEST_PER_JOB_KEY = ['site-log', 'latest-per-job'] as const;

/** The entries without a job (src/siteLog/useNoJobEntries.ts). */
export const WITHOUT_JOB_KEY = ['site-log', 'without-job'] as const;

/**
 * Every list an entry can be in, read again.
 *
 * For whoever saves an entry or puts it on a job: the screens underneath stay
 * mounted, and without this a job would go on showing its entries as they
 * were before.
 */
export function refreshEntryLists(qc: QueryClient): void {
  for (const queryKey of [
    ['site-log', 'mine'],
    ['site-log', 'job'],
    LATEST_PER_JOB_KEY,
    WITHOUT_JOB_KEY,
  ]) {
    // A read that left before the change would bring the old rows back, and
    // the second line replaces it only in a list that has rows on the screen.
    void qc.cancelQueries({ queryKey });
    void qc.invalidateQueries({ queryKey });
  }
}
