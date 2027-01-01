/** Pay day as the server gives it, with days counted from today. What the
 * server works out follows from the attendance here as well. */
import type {
  CoveredDay,
  LeftOutWorker,
  PayDay,
  PayDayLine,
  PayDayRecord,
  PayDaySettings,
  PayDayWorker,
  PayList,
  WorkerPayment,
  WorkerPaymentDetail,
} from '../../api/payDay';
import { BUILDER, day } from '../../money/__tests__/support';

export const NOW = 'GET /pay-day';
export const SAVE_SETTINGS = 'PATCH /pay-day/settings';
export const TURN_OFF = 'POST /pay-day/settings/turn-off';
export const PAY = 'POST /pay-day/payments';
export const PAST = 'GET /pay-day/payments';

const DAY_HOURS = 10;

export function worker(id: string, name: string, o: Partial<PayDayWorker> = {}): PayDayWorker {
  return { worker_id: id, display_name: name, note: null, is_active: true, ...o };
}
export const ANN = worker('w1', 'Ann');
export const BEN = worker('w2', 'Ben');
export const CAL = worker('w3', 'Cal');

/** A full day of eight hours at $45, unless said otherwise. */
export function record(n: number, o: Partial<PayDayRecord> = {}): PayDayRecord {
  return {
    work_date: day(n),
    job_name: 'Smith House',
    day_fraction: '1.0',
    hours: '8.00',
    rate: '45.00',
    ...o,
  };
}

const hoursOf = (r: PayDayRecord) =>
  r.hours === null ? Number(r.day_fraction) * DAY_HOURS : Number(r.hours);
const sum = (records: PayDayRecord[], of: (r: PayDayRecord) => number) =>
  records.reduce((all, r) => all + of(r), 0);

export function line(
  who: PayDayWorker,
  records: PayDayRecord[],
  o: Partial<PayDayLine> = {},
): PayDayLine {
  const withoutRate = records.filter((r) => r.rate === null).length;
  return {
    worker: who,
    days: sum(records, (r) => Number(r.day_fraction)).toFixed(1),
    hours: sum(records, hoursOf).toFixed(2),
    cost:
      withoutRate > 0 ? null : sum(records, (r) => hoursOf(r) * Number(r.rate)).toFixed(2),
    without_rate: withoutRate,
    without_hours: records.filter((r) => r.hours === null).length,
    over_a_day: [],
    earlier: [],
    paid_before: [],
    records,
    // As the server's: it names exactly these records.
    seen: [who.worker_id, ...records.map((r) => `${r.work_date} ${r.hours} ${r.rate}`)].join('/'),
    ...o,
  };
}

export function paid(
  id: string,
  who: PayDayWorker,
  o: Partial<WorkerPayment> = {},
): WorkerPayment {
  return {
    worker_payment_id: id,
    worker: who,
    pay_day: day(0),
    amount: '1800.00',
    paid_on: day(0),
    attendance_cost: '1800.00',
    days: '5.0',
    hours: '40.00',
    changed: false,
    recorded_by: BUILDER,
    created_at: `${day(0)}T01:00:00Z`,
    taken_back_at: null,
    taken_back_by: null,
    ...o,
  };
}

/** Not paid through the list; putting them back starts with this day. */
export const leftOut = (who: PayDayWorker, n: number): LeftOutWorker => ({
  ...who,
  back_from: day(n),
});

export function details(
  p: WorkerPayment,
  covered: (PayDayRecord | CoveredDay)[],
): WorkerPaymentDetail {
  return {
    ...p,
    last_day: day(-5),
    default_day_hours: `${DAY_HOURS}.00`,
    covered: covered.map((r) => ({
      changed: false,
      now: { day_fraction: r.day_fraction, hours: r.hours },
      ...r,
    })),
  };
}

/** The list of the pay day `n` days from today, for the week before it. */
export function payList(
  n: number,
  open: PayDayLine[],
  done: WorkerPayment[] = [],
  o: Partial<PayList> = {},
): PayList {
  return {
    pay_day: day(n),
    first_day: day(n - 11),
    last_day: day(n - 5),
    default_day_hours: `${DAY_HOURS}.00`,
    open,
    paid: done,
    open_cost: open.reduce((all, l) => all + Number(l.cost ?? 0), 0).toFixed(2),
    paid_amount: done.reduce((all, p) => all + Number(p.amount), 0).toFixed(2),
    ...o,
  };
}

export const SETTINGS: PayDaySettings = {
  is_on: true,
  frequency: 'weekly',
  up_to: 'before',
  counted_from: day(-11),
  version: 3,
};

export function payDay(list: PayList | null, o: Partial<PayDay> = {}): PayDay {
  return {
    settings: { ...SETTINGS, is_on: list !== null },
    list,
    coming: list === null ? [] : [list.pay_day, day(14), day(21)],
    before: null,
    left_out: [],
    ...o,
  };
}
export const NEVER_SET_UP = payDay(null, { settings: null });
