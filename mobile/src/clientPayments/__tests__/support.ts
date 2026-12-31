/** Client payments as the server gives them, with days counted from today. */
import type { ClientPayment, ClientPaymentReceipt } from '../../api/clientPayments';
import { ADMIN } from '../../siteLog/__tests__/support/screens';
import { addDaysISO, todayISO } from '../../util/dates';

const BUILDER = { user_id: ADMIN.user_id, full_name: ADMIN.full_name };

/** The ISO day this many days from today. */
export const day = (n: number): string => addDaysISO(todayISO(), n);

/** The same day as a list shows it: "22/12". */
export function shortDay(n: number): string {
  const [, month, date] = day(n).split('-').map(Number);
  return `${date}/${month}`;
}

export function receipt(
  id: string,
  amount: string,
  receivedOn: string,
  o: Partial<ClientPaymentReceipt> = {},
): ClientPaymentReceipt {
  return {
    receipt_id: id,
    amount,
    received_on: receivedOn,
    recorded_by: BUILDER,
    created_at: `${receivedOn}T01:00:00Z`,
    taken_back_at: null,
    taken_back_by: null,
    ...o,
  };
}

/** Recorded by mistake, and taken back since. */
export const takenBack = (r: ClientPaymentReceipt): ClientPaymentReceipt => ({
  ...r,
  taken_back_at: r.created_at,
  taken_back_by: BUILDER,
});

/** What was received, and what is still open, follow from the receipts. */
export function payment(id: string, o: Partial<ClientPayment> = {}): ClientPayment {
  const amount = o.amount ?? '27500.00';
  const receipts = o.receipts ?? [];
  const counted = receipts.filter((r) => r.taken_back_at === null);
  const received = counted.reduce((sum, r) => sum + Number(r.amount), 0);
  return {
    client_payment_id: id,
    version: 1,
    job: { job_id: 'job-1', job_name: 'Smith House', job_code: null, status: 'active' },
    name: 'Frame',
    amount,
    expected_on: null,
    asked_on: null,
    due_on: null,
    received: received.toFixed(2),
    outstanding: (Number(amount) - received).toFixed(2),
    last_received_on: counted.map((r) => r.received_on).sort().at(-1) ?? null,
    receipts,
    created_by: BUILDER,
    created_at: '2026-12-01T01:00:00Z',
    updated_at: '2026-12-01T01:00:00Z',
    ...o,
  };
}
