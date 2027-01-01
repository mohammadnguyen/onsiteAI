import type { ClientPayment } from '../api/clientPayments';
import { useSave } from '../money/useSave';
import { CLIENT_PAYMENTS } from './area';
import { rememberPayment } from './queries';

/** One change to a client payment. Taking one off the list answers nothing. */
export function useSavePayment() {
  return useSave<ClientPayment | void>(CLIENT_PAYMENTS, (qc, p) => {
    if (p) rememberPayment(qc, p);
  });
}
