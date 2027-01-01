/**
 * Pay day (DEC-PAYDAY-001): the API surface, typed locally.
 *
 * Mirrors backend/app/schemas/pay_day.py. Like src/api/clientPayments.ts, not
 * generated from the OpenAPI types.
 *
 * Amounts, days, hours and rates are strings ("1350.00", "4.5"); the server
 * works them out from the attendance. Dates are YYYY-MM-DD. Every change
 * answers with what `getPayDay` would say after it. All of it is for the
 * builder only; the server enforces that.
 */
import { api } from './client';

export type PayFrequency = 'weekly' | 'fortnightly' | 'monthly';

/** Which days a pay day pays: the last full week, two weeks or month before
 * it, or everything up to and including it. */
export type PayUpTo = 'before' | 'pay_day';

export type PayDayUser = { user_id: string; full_name: string };

export type PayDayWorker = {
  worker_id: string;
  display_name: string;
  /** From the roster; tells two workers of the same name apart. */
  note: string | null;
  is_active: boolean;
};

/** One who is not paid through the list. */
export type LeftOutWorker = PayDayWorker & {
  /** What putting them back starts with; the builder can choose another day. */
  back_from: string;
};

export type PayDaySettings = {
  is_on: boolean;
  frequency: PayFrequency;
  up_to: PayUpTo;
  /** Attendance from before this day is on no list. */
  counted_from: string;
  version: number;
};

/** One attendance record: a worker on a Job on a day. */
export type PayDayRecord = {
  work_date: string;
  job_name: string;
  day_fraction: string;
  /** Null: not recorded; it counts with its part of the default day. */
  hours: string | null;
  rate: string | null;
};

/** A worker with attendance that no payment covers. */
export type PayDayLine = {
  worker: PayDayWorker;
  days: string;
  hours: string;
  /** What the attendance costs; null when a record has no rate. */
  cost: string | null;
  /** Records without a rate, and records without hours. */
  without_rate: number;
  without_hours: number;
  /** Dates with more than one day on them. */
  over_a_day: string[];
  /** Dates from before this pay day's own period. */
  earlier: string[];
  /** Dates on which a payment covers attendance of this worker already. */
  paid_before: string[];
  /** Oldest first. */
  records: PayDayRecord[];
  /** Names exactly this attendance, as it was read. */
  seen: string;
};

/** What the builder says a worker got, and the attendance it covers. */
export type WorkerPayment = {
  worker_payment_id: string;
  worker: PayDayWorker;
  pay_day: string;
  amount: string;
  paid_on: string;
  /** What the attendance came to then; null when a record had no rate. */
  attendance_cost: string | null;
  days: string;
  hours: string;
  /** The attendance it covered was changed or deleted since. */
  changed: boolean;
  recorded_by: PayDayUser | null;
  created_at: string;
  /** Set: recorded by mistake and taken back; its days are open again. */
  taken_back_at: string | null;
  taken_back_by: PayDayUser | null;
};

/** A record as it was when the payment was entered. */
export type CoveredDay = PayDayRecord & {
  changed: boolean;
  /** What stands there now; null when it was deleted. */
  now: { day_fraction: string; hours: string | null } | null;
};

export type WorkerPaymentDetail = WorkerPayment & {
  last_day: string;
  default_day_hours: string;
  covered: CoveredDay[];
};

export type PayList = {
  pay_day: string;
  /** The period this pay day is for. Older open days are on it as well. */
  first_day: string;
  last_day: string;
  default_day_hours: string;
  open: PayDayLine[];
  paid: WorkerPayment[];
  /** Of the open lines that have a cost. */
  open_cost: string;
  paid_amount: string;
};

export type PayDay = {
  /** Null: never set up. */
  settings: PayDaySettings | null;
  /** The latest pay day while somebody on it is open and until the day it was
   * done is over, then the next one. Null while pay day is off. */
  list: PayList | null;
  /** The next pay days, without one whose list is done. */
  coming: string[];
  /** The one before the list's. */
  before: { pay_day: string; people: number; amount: string } | null;
  left_out: LeftOutWorker[];
};

export type WorkerPayments = {
  /** Newest pay day first, the ones taken back included. */
  payments: WorkerPayment[];
  /** There are pay days before the oldest one here. */
  more: boolean;
};

export async function getPayDay(): Promise<PayDay> {
  const r = await api.get<PayDay>('/pay-day');
  return r.data;
}

/** Switch it on, or change it. Without `next_pay_day` the running series goes
 * on; without `counted_from` the server works out the first day, or keeps it. */
export async function savePayDaySettings(body: {
  /** 0 when pay day was never set up. */
  expected_version: number;
  frequency: PayFrequency;
  next_pay_day?: string;
  up_to: PayUpTo;
  counted_from?: string;
}): Promise<PayDay> {
  const r = await api.patch<PayDay>('/pay-day/settings', body);
  return r.data;
}

export async function turnPayDayOff(expectedVersion: number): Promise<PayDay> {
  const r = await api.post<PayDay>('/pay-day/settings/turn-off', {
    expected_version: expectedVersion,
  });
  return r.data;
}

/** These workers were paid. All of them are recorded or none; sent again with
 * the same `create_client_id`s, nothing is recorded twice. */
export async function recordWorkersPaid(body: {
  pay_day: string;
  paid_on: string;
  items: { create_client_id: string; worker_id: string; seen: string; amount: string }[];
}): Promise<PayDay> {
  const r = await api.post<PayDay>('/pay-day/payments', body);
  return r.data;
}

/** `before`: only pay days before this one. */
export async function listWorkerPayments(before: string | null): Promise<WorkerPayments> {
  const r = await api.get<WorkerPayments>('/pay-day/payments', {
    params: before === null ? {} : { before },
  });
  return r.data;
}

export async function getWorkerPayment(id: string): Promise<WorkerPaymentDetail> {
  const r = await api.get<WorkerPaymentDetail>(`/pay-day/payments/${id}`);
  return r.data;
}

export async function takeBackWorkerPayment(id: string): Promise<PayDay> {
  const r = await api.post<PayDay>(`/pay-day/payments/${id}/take-back`);
  return r.data;
}

/** Not paid through the list, for instance because they send a bill. */
export async function leaveWorkerOut(workerId: string): Promise<PayDay> {
  const r = await api.post<PayDay>(`/pay-day/workers/${workerId}/leave-out`);
  return r.data;
}

/** On the list again, with attendance from this day on. */
export async function putWorkerBack(workerId: string, countedFrom: string): Promise<PayDay> {
  const r = await api.post<PayDay>(`/pay-day/workers/${workerId}/put-back`, {
    counted_from: countedFrom,
  });
  return r.data;
}
