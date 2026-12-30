import { useMemo } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';

import { JOB_PAGE_SIZE, listWithoutJob } from '../api/siteLog';
import { useAuthStore } from '../store/auth';
import { WITHOUT_JOB_KEY } from './entryLists';
import { uniqueEntries } from './useJobEntries';
import { useNextPart } from './useNextPart';

/**
 * The entries without a job, newest first: the line on "My site log" counts
 * them, and its page lists them. One query for both, so the page opens with
 * what has been counted.
 */
export function useNoJobEntries() {
  const accessToken = useAuthStore((s) => s.accessToken);
  const q = useInfiniteQuery({
    queryKey: WITHOUT_JOB_KEY,
    initialPageParam: 0,
    queryFn: ({ pageParam }) => listWithoutJob(pageParam),
    getNextPageParam: (last, pages) =>
      last.length < JOB_PAGE_SIZE ? undefined : pages.length * JOB_PAGE_SIZE,
    enabled: !!accessToken,
  });
  const rows = useMemo(() => uniqueEntries(q.data?.pages ?? []), [q.data]);
  const next = useNextPart(q, 'without-job');
  return { q, rows, next };
}
