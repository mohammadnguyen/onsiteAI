import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';

import {
  getPayment,
  listJobPayments,
  listOpenPayments,
  type ClientPayment,
  type JobClientPayments,
  type OpenClientPayments,
} from '../api/clientPayments';
import { centsOf } from '../money/amounts';
import { useAuthStore } from '../store/auth';
import { CLIENT_PAYMENTS } from './area';

/** Everything about client payments sits under this key: one change to a
 * payment makes all of it old. */
export const PAYMENTS_KEY = CLIENT_PAYMENTS.key;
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

/** The same list as it was read last, by whichever page did. Asks for nothing. */
export function useOpenPaymentsAsRead() {
  return useQuery({ queryKey: OPEN_KEY, queryFn: listOpenPayments, enabled: false });
}

/** The payment as the lists already on the phone have it, the newest of them. */
function onAList(qc: QueryClient, id: string): ClientPayment | undefined {
  return qc
    .getQueriesData<{ payments?: ClientPayment[] }>({ queryKey: PAYMENTS_KEY })
    .flatMap(([, list]) => list?.payments ?? [])
    .filter((p) => p.client_payment_id === id)
    .sort((a, b) => b.version - a.version)[0];
}

export function usePayment(id: string | null) {
  const accessToken = useAuthStore((s) => s.accessToken);
  const qc = useQueryClient();
  return useQuery({
    queryKey: oneKey(id ?? ''),
    queryFn: () => getPayment(id ?? ''),
    enabled: !!accessToken && !!id,
    // It is read all the same. Without a signal its page still shows what
    // the list it was opened from says.
    initialData: () => onAList(qc, id ?? ''),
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
  qc.setQueryData<OpenClientPayments>(OPEN_KEY, (old) => {
    if (!old) return old;
    const payments = change(old.payments);
    return {
      payments: payments.filter((p) => centsOf(p.outstanding) > 0),
      jobs_without_payments: old.jobs_without_payments.filter(
        (job) => !payments.some((p) => p.job.job_id === job.job_id),
      ),
    };
  });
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
