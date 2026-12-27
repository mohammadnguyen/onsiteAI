import { useMemo } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';

import {
  JOB_PAGE_SIZE,
  listJobEntries,
  listLatestPerJob,
  type AuthoredEntry,
} from '../api/siteLog';
import { useAuthStore } from '../store/auth';
import { LATEST_PER_JOB_KEY, jobEntriesKey } from './entryLists';
import { useNextPart } from './useNextPart';

/**
 * Each entry once, in the order the pages came.
 *
 * Pages are cut by position. An entry saved between two reads pushes the rest
 * down by one, and the next page then starts with the row the last one ended
 * on.
 */
export function uniqueEntries(pages: readonly AuthoredEntry[][]): AuthoredEntry[] {
  const seen = new Set<string>();
  return pages.flat().filter((e) => {
    if (seen.has(e.site_log_event_id)) return false;
    seen.add(e.site_log_event_id);
    return true;
  });
}

/**
 * The entries on one job (DEC-SITELOG-JOB-001), newest first: the page's card
 * shows the first few of them, its list all of them.
 */
export function useJobEntries(jobId: string | null) {
  const accessToken = useAuthStore((s) => s.accessToken);
  const q = useInfiniteQuery({
    queryKey: jobEntriesKey(jobId ?? ''),
    initialPageParam: 0,
    queryFn: ({ pageParam }) => listJobEntries(jobId ?? '', pageParam),
    getNextPageParam: (last, pages) =>
      last.length < JOB_PAGE_SIZE ? undefined : pages.length * JOB_PAGE_SIZE,
    enabled: !!accessToken && !!jobId,
  });
  const rows = useMemo(() => uniqueEntries(q.data?.pages ?? []), [q.data]);
  const { loadMore } = useNextPart(q, jobId ?? '');
  return { q, rows, loadMore };
}

export type JobEntries = ReturnType<typeof useJobEntries>;

/**
 * The newest entry of each active job, by job.
 *
 * A request of its own, so the Jobs list never waits for it and never fails
 * with it: without an answer there is simply no line under the jobs.
 */
export function useLatestPerJob() {
  const accessToken = useAuthStore((s) => s.accessToken);
  const q = useQuery({
    queryKey: LATEST_PER_JOB_KEY,
    queryFn: listLatestPerJob,
    enabled: !!accessToken,
  });
  const byJob = useMemo(() => new Map(q.data?.map((e) => [e.job_id, e])), [q.data]);
  return { byJob, refetch: q.refetch };
}
