import type { Area } from '../money/area';

export const CLIENT_PAYMENTS: Area = {
  texts: 'clientPayments',
  // Every word backend/app/services/client_payments can answer with.
  refusals: [
    'payment_not_found',
    'receipt_not_found',
    'job_not_found',
    'payment_changed',
    'key_reused',
    'payment_has_money',
    'looks_recorded',
    'received_in_full',
    'below_received',
    'above_outstanding',
    'name_missing',
    'name_too_long',
    'amount_missing',
    'date_in_future',
    'date_too_far',
    'due_before_asked',
  ],
  key: ['client-payments'],
};
