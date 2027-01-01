/**
 * What follows from the dates of a client payment (DEC-CLIENT-PAY-001), on
 * the reader's own day. Worked out when it is shown; never stored, never sent.
 */
import type { ClientPayment, ClientPaymentReceipt } from '../api/clientPayments';
import { centsOf } from '../money/amounts';
import { daysBetweenISO } from '../util/dates';

/**
 * `question`: the expected day has come, and only the builder knows whether
 * the payment can be asked for yet. The app asks; it never says that a stage
 * is finished.
 */
export type Stage = 'received' | 'overdue' | 'waiting' | 'question' | 'later' | 'no_day';

export function stageOf(
  p: Pick<ClientPayment, 'outstanding' | 'asked_on' | 'due_on' | 'expected_on'>,
  today: string,
): Stage {
  if (centsOf(p.outstanding) <= 0) return 'received';
  // From the day after the due day.
  if (p.asked_on !== null) return p.due_on !== null && p.due_on < today ? 'overdue' : 'waiting';
  if (p.expected_on === null) return 'no_day';
  return p.expected_on <= today ? 'question' : 'later';
}

export function byStage(
  payments: readonly ClientPayment[],
  today: string,
): Record<Stage, ClientPayment[]> {
  const groups: Record<Stage, ClientPayment[]> = {
    received: [],
    overdue: [],
    waiting: [],
    question: [],
    later: [],
    no_day: [],
  };
  for (const p of payments) groups[stageOf(p, today)].push(p);
  return groups;
}

const USUAL_TERM_DAYS = 7;

/** How many days the client had to pay the last time on this Job, or a week. */
export function usualTerm(payments: readonly ClientPayment[]): number {
  let last: { asked: string; due: string } | null = null;
  for (const { asked_on: asked, due_on: due } of payments) {
    if (asked !== null && due !== null && (last === null || asked >= last.asked)) {
      last = { asked, due };
    }
  }
  return last ? daysBetweenISO(last.asked, last.due) : USUAL_TERM_DAYS;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Money already recorded that this could be again: the same amount, arrived
 * within a day of it or entered within the last day. Looked for on every
 * payment given, because the same transfer is easily put on two lines.
 */
export function looksRecorded(
  payments: readonly ClientPayment[],
  amount: string,
  receivedOn: string,
  now: number = Date.now(),
): { payment: ClientPayment; receipt: ClientPaymentReceipt } | null {
  for (const payment of payments) {
    for (const receipt of payment.receipts) {
      if (receipt.taken_back_at !== null) continue;
      if (centsOf(receipt.amount) !== centsOf(amount)) continue;
      const near = Math.abs(daysBetweenISO(receipt.received_on, receivedOn)) <= 1;
      const justNow = now - Date.parse(receipt.created_at) < DAY_MS;
      if (near || justNow) return { payment, receipt };
    }
  }
  return null;
}
