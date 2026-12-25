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
  void qc.invalidateQueries({ queryKey: ['site-log', 'mine'] });
  void qc.invalidateQueries({ queryKey: ['site-log', 'job'] });
  void qc.invalidateQueries({ queryKey: LATEST_PER_JOB_KEY });
}
