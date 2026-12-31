import { useQuery, type QueryClient } from '@tanstack/react-query';

import {
  getPayment,
  listJobPayments,
  listOpenPayments,
  type ClientPayment,
  type JobClientPayments,
  type OpenClientPayments,
} from '../api/clientPayments';
import { useAuthStore } from '../store/auth';
import { centsOf } from './amounts';

/** Everything about client payments sits under this key: one change to a
 * payment makes all of it old. */
export const PAYMENTS_KEY = ['client-payments'];
const OPEN_KEY = [...PAYMENTS_KEY, 'open'];
const jobKey = (jobId: string) => [...PAYMENTS_KEY, 'job', jobId];
const oneKey = (id: string) => [...PAYMENTS_KEY, 'one', id];

export function useJobPayments(jobId: string | null) {
  const accessToken = useAuthStore((s) => s.accessToken);
  return useQuery({
    queryKey: jobKey(jobId ?? ''),
    queryFn: () => listJobPayments(jobId ?? ''),
    enabled: !!accessToken && !!jobId,
  });
}

export function useOpenPayments() {
  const accessToken = useAuthStore((s) => s.accessToken);
  return useQuery({ queryKey: OPEN_KEY, queryFn: listOpenPayments, enabled: !!accessToken });
}

export function usePayment(id: string | null) {
  const accessToken = useAuthStore((s) => s.accessToken);
  return useQuery({
    queryKey: oneKey(id ?? ''),
    queryFn: () => getPayment(id ?? ''),
    enabled: !!accessToken && !!id,
  });
}

/** A Job's list changed on the phone, with the sums the server would give. */
export function withSums(payments: ClientPayment[]): JobClientPayments {
  const sum = (of: ClientPayment[], amount: (p: ClientPayment) => string) =>
    (of.reduce((cents, p) => cents + centsOf(amount(p)), 0) / 100).toFixed(2);
  return {
    payments,
    planned: sum(payments, (p) => p.amount),
    received: sum(payments, (p) => p.received),
    waiting: sum(
      payments.filter((p) => p.asked_on !== null),
      (p) => p.outstanding,
    ),
    not_asked: sum(
      payments.filter((p) => p.asked_on === null),
      (p) => p.outstanding,
    ),
  };
}

function changeLists(
  qc: QueryClient,
  jobId: string,
  change: (payments: ClientPayment[]) => ClientPayment[],
): void {
  qc.setQueryData<JobClientPayments>(jobKey(jobId), (old) =>
    old ? withSums(change(old.payments)) : old,
  );
  qc.setQueryData<OpenClientPayments>(OPEN_KEY, (old) =>
    old
      ? { ...old, payments: change(old.payments).filter((p) => centsOf(p.outstanding) > 0) }
      : old,
  );
}

/**
 * Put the server's answer into the lists already on the phone. They are read
 * again right after, but on a weak signal that takes a while, and until then
 * a line would go on offering the button that was just used.
 */
export function rememberPayment(qc: QueryClient, p: ClientPayment): void {
  const same = (x: ClientPayment) => x.client_payment_id === p.client_payment_id;
  qc.setQueryData(oneKey(p.client_payment_id), p);
  changeLists(qc, p.job.job_id, (payments) =>
    payments.some(same) ? payments.map((x) => (same(x) ? p : x)) : [...payments, p],
  );
}

/** The same for a payment that was taken off the list. */
export function forgetPayment(qc: QueryClient, p: ClientPayment): void {
  // Its own page is on the way out. Reading it once more would only make that
  // page say, while it leaves, that the payment does not exist.
  void qc.cancelQueries({ queryKey: oneKey(p.client_payment_id) });
  changeLists(qc, p.job.job_id, (payments) =>
    payments.filter((x) => x.client_payment_id !== p.client_payment_id),
  );
}
