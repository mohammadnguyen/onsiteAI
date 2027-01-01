import { useInfiniteQuery, useQuery } from '@tanstack/react-query';

import {
  getPayDay,
  getWorkerPayment,
  listWorkerPayments,
  type PayDay,
} from '../api/payDay';
import { useSave } from '../money/useSave';
import { useNextPart } from '../siteLog/useNextPart';
import { useAuthStore } from '../store/auth';
import { PAY_DAY } from './area';

const NOW_KEY = [...PAY_DAY.key, 'now'];

/** The settings, the list that is up now, and the pay days ahead. */
export function usePayDay() {
  const accessToken = useAuthStore((s) => s.accessToken);
  return useQuery({ queryKey: NOW_KEY, queryFn: getPayDay, enabled: !!accessToken });
}

/** The same as it was read last, by whichever page did. Asks for nothing. */
export function usePayDayAsRead() {
  return useQuery({ queryKey: NOW_KEY, queryFn: getPayDay, enabled: false });
}

export function useWorkerPayment(id: string | null) {
  const accessToken = useAuthStore((s) => s.accessToken);
  return useQuery({
    queryKey: [...PAY_DAY.key, 'one', id ?? ''],
    queryFn: () => getWorkerPayment(id ?? ''),
    enabled: !!accessToken && !!id,
  });
}

/** What was recorded, a few pay days at a time. */
export function usePastPayments() {
  const accessToken = useAuthStore((s) => s.accessToken);
  const q = useInfiniteQuery({
    queryKey: [...PAY_DAY.key, 'past'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => listWorkerPayments(pageParam),
    getNextPageParam: ({ payments, more }) =>
      more && payments.length > 0 ? payments[payments.length - 1].pay_day : null,
    enabled: !!accessToken,
  });
  return { q, next: useNextPart(q, 'past') };
}

/** One change to pay day. The server answers with how it stands after it. */
export function useSavePayDay() {
  return useSave<PayDay>(PAY_DAY, (qc, now) => qc.setQueryData(NOW_KEY, now));
}
