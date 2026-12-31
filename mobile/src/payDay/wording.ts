/** What the pages say about a worker's attendance. */
import type { TFunction } from 'i18next';

import type { PayDayLine, PayDayRecord, PayDayWorker } from '../api/payDay';
import { formatDayShort } from '../util/dates';
import { formatHoursShort } from '../util/time';

const hoursOf = (value: string | number) => formatHoursShort(Number(value));

/** "4.5 days, 36 h" */
export function work(a: { days: string; hours: string }, t: TFunction): string {
  return t('payDay.line.work', { count: Number(a.days), hours: hoursOf(a.hours) });
}

/** One record. Without hours it counts with its part of the default day. */
export function workOn(
  r: Pick<PayDayRecord, 'day_fraction' | 'hours'>,
  dayHours: string,
  t: TFunction,
): string {
  if (r.hours !== null) return work({ days: r.day_fraction, hours: r.hours }, t);
  return t('payDay.day.no_hours', {
    count: Number(r.day_fraction),
    hours: hoursOf(Number(r.day_fraction) * Number(dayHours)),
  });
}

const FEW = 3;

/** The first few: somebody may have been left open for months. */
function few(days: string[], today: string, t: TFunction): string {
  const shown = days.slice(0, FEW).map((day) => formatDayShort(day, today));
  const more = days.length - FEW;
  const list = shown.join(t('payDay.comma'));
  return more > 0 ? t('payDay.line.more_days', { days: list, more }) : list;
}

/** What tells a worker from another of the same name, and who has left. */
export function whoIs(worker: PayDayWorker, t: TFunction): string[] {
  const lines = worker.note ? [worker.note] : [];
  return worker.is_active ? lines : [...lines, t('labour.deactivated_badge')];
}

/** What a line comes from, and what in it is easily a mistake. */
export function madeOf(
  line: PayDayLine,
  dayHours: string,
  today: string,
  t: TFunction,
): string[] {
  const lines = [work(line, t)];
  if (line.without_rate > 0) {
    lines.push(t('payDay.line.without_rate', { count: line.without_rate }));
  }
  if (line.without_hours > 0) {
    lines.push(
      t('payDay.line.without_hours', { count: line.without_hours, hours: hoursOf(dayHours) }),
    );
  }
  if (line.over_a_day.length > 0) {
    lines.push(t('payDay.line.over_a_day', { days: few(line.over_a_day, today, t) }));
  }
  if (line.earlier.length > 0) {
    lines.push(t('payDay.line.earlier', { days: few(line.earlier, today, t) }));
  }
  return lines;
}

/** Dates they were paid for once. It may be the same day again or more work on
 * it: only the builder can tell. */
export function paidBefore(line: PayDayLine, today: string, t: TFunction): string | null {
  const days = line.paid_before;
  return days.length === 0
    ? null
    : t('payDay.line.paid_before', { days: few(days, today, t) });
}

/** "Worker A, Worker B" */
export const namesOf = (workers: PayDayWorker[], t: TFunction) =>
  workers.map((worker) => worker.display_name).join(t('payDay.comma'));
