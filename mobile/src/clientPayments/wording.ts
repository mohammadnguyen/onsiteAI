/** What a list says about a payment, below its name. */
import type { TFunction } from 'i18next';

import type { ClientPayment } from '../api/clientPayments';
import { centsOf, money } from '../money/amounts';
import { daysBetweenISO, formatDayShort } from '../util/dates';
import { localizeJobStatus } from '../util/jobStatus';
import { stageOf, type Stage } from './rules';

const partHasArrived = (p: ClientPayment) => centsOf(p.received) > 0 && centsOf(p.outstanding) > 0;

/** Part of it has arrived: how much, and how much has not. */
function partlyReceived(p: ClientPayment, t: TFunction): string[] {
  if (!partHasArrived(p)) return [];
  const amounts = { received: money(p.received), open: money(p.outstanding) };
  return [t('clientPayments.line.partly', amounts)];
}

function expected(iso: string, today: string, t: TFunction): string {
  if (iso === today) return t('clientPayments.line.expected_today');
  return t('clientPayments.line.expected', { day: formatDayShort(iso, today) });
}

const dayOf = (iso: string | null, today: string) => (iso === null ? '' : formatDayShort(iso, today));

/** Above a form about it: the days on it, if any, and how much has arrived. */
export function standing(p: ClientPayment, today: string, t: TFunction): string[] {
  const lines = partlyReceived(p, t);
  if (p.asked_on !== null) {
    const days = { asked: dayOf(p.asked_on, today), due: dayOf(p.due_on, today) };
    return [t('clientPayments.line.asked', days), ...lines];
  }
  return p.expected_on === null ? lines : [expected(p.expected_on, today, t), ...lines];
}

/** In the list of its Job. */
export function onItsJob(p: ClientPayment, today: string, t: TFunction): string[] {
  const stage = stageOf(p, today);
  if (stage === 'received') {
    const parts = p.receipts.filter((r) => r.taken_back_at === null).length;
    const last = dayOf(p.last_received_on, today);
    return [
      parts > 1
        ? t('clientPayments.line.received_parts', { count: parts, day: last })
        : t('clientPayments.line.received', { day: last }),
    ];
  }
  const lines = standing(p, today, t);
  if (stage === 'question') return [...lines, t('clientPayments.line.question')];
  return stage === 'no_day' ? [t('clientPayments.line.no_day'), ...lines] : lines;
}

/** How many are overdue, and for how many the question is due: that one is a
 * question and not a finding, so the two are counted apart. */
export function counted(
  { overdue, question }: Pick<Record<Stage, readonly ClientPayment[]>, 'overdue' | 'question'>,
  t: TFunction,
): string[] {
  const parts: string[] = [];
  if (overdue.length > 0) {
    parts.push(t('clientPayments.home.overdue', { count: overdue.length }));
  }
  if (question.length > 0) {
    parts.push(t('clientPayments.home.question', { count: question.length }));
  }
  return parts;
}

/** In the list over all Jobs, whose headings say how it stands. The amount
 * beside it is what is still open. */
export function amongAll(p: ClientPayment, today: string, t: TFunction): string[] {
  const lines: string[] = [];
  if (p.due_on !== null) {
    const day = formatDayShort(p.due_on, today);
    const late = daysBetweenISO(p.due_on, today);
    lines.push(
      late > 0
        ? t('clientPayments.line.overdue', { day, count: late })
        : t('clientPayments.line.due', { day }),
    );
  } else if (p.expected_on !== null) {
    lines.push(expected(p.expected_on, today, t));
  }
  if (partHasArrived(p)) {
    const amounts = { received: money(p.received), amount: money(p.amount) };
    lines.push(t('clientPayments.line.part_of', amounts));
  }
  // The money is owed whether or not the Job is finished.
  if (p.job.status !== 'active') lines.push(localizeJobStatus(p.job.status, t));
  return lines;
}
