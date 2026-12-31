import type { Area } from '../money/area';

export const PAY_DAY: Area = {
  texts: 'payDay',
  // Every word backend/app/services/pay_day can answer with.
  refusals: [
    'payment_not_found',
    'taken_back',
    'worker_not_found',
    'settings_changed',
    'list_changed',
    'key_reused',
    'pay_day_missing',
    'pay_day_in_past',
    'date_too_far',
    'date_in_future',
    'counted_from_too_late',
    'worker_twice',
    'key_twice',
  ],
  key: ['pay-day'],
};
