/**
 * On which days the phone is to remind the builder, and with which words
 * (DEC-PAYDAY-001, DEC-CLIENT-PAY-001): worked out from what the app read
 * last. One of each kind a day at most, and none of them names a person, a Job
 * or an amount: anybody can read them on a locked phone.
 */
import type { TFunction } from 'i18next';

import type { ClientPayment, OpenClientPayments } from '../api/clientPayments';
import type { PayDay } from '../api/payDay';
import { byStage } from '../clientPayments/rules';
import { counted } from '../clientPayments/wording';
import { centsOf } from '../money/amounts';
import { addDaysISO } from '../util/dates';

export type ReminderKind = 'payDay' | 'clientPayments';

/** A day and a time of day ("15:00") on the phone's own clock. */
export type Moment = { day: string; time: string };
/** What the phone is to say on that day. */
export type Notice = { day: string; title: string; body: string };
export type Reminder = Moment & Notice;

/** iOS keeps 64 for an app, and drops the rest without a word. */
const MOST = 20;

/** The server leaves out a pay day whose list is done. */
export function forPayDay({ coming }: PayDay, t: TFunction): Notice[] {
  const title = t('reminders.notice.payDay.title');
  const body = t('reminders.notice.payDay.body');
  return coming.map((day) => ({ day, title, body }));
}

/** The day it is expected; once it was asked for, the first day it is overdue. */
function turnsOn(p: ClientPayment): string | null {
  if (centsOf(p.outstanding) <= 0) return null;
  if (p.asked_on === null) return p.expected_on;
  return p.due_on === null ? null : addDaysISO(p.due_on, 1);
}

/** Says what the line on Home will say on that day. */
export function forClientPayments({ payments }: OpenClientPayments, t: TFunction): Notice[] {
  const days = new Set(payments.map(turnsOn).filter((day) => day !== null));
  return [...days].map((day) => ({
    day,
    title: t('reminders.notice.clientPayments.title'),
    body: t('reminders.notice.clientPayments.body', {
      parts: counted(byStage(payments, day), t).join(' · '),
    }),
  }));
}

const twoDigits = (n: number) => String(n).padStart(2, '0');
export const timeOf = (at: Date) => `${twoDigits(at.getHours())}:${twoDigits(at.getMinutes())}`;
const sortable = ({ day, time }: Moment) => `${day}T${time}`;

/** Those still to come, the soonest first. */
export function ahead<T extends Moment>(moments: readonly T[], today: string, time: string): T[] {
  const now = sortable({ day: today, time });
  return moments
    .filter((m) => sortable(m) > now)
    .sort((a, b) => sortable(a).localeCompare(sortable(b)))
    .slice(0, MOST);
}
