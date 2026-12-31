import { useState } from 'react';

import type { ClientPayment } from '../api/clientPayments';
import type { PaymentSaver } from './useSavePayment';

/**
 * What a form decides about: the payment as it was when the form was opened.
 * The page reads on by itself, so a change from another phone would otherwise
 * be overwritten without a word. This way the server refuses, the form says
 * so, and saving once more is about the payment as it then stands.
 */
export function useSeenVersion(p: ClientPayment, saver: PaymentSaver): number {
  const [opened] = useState(p.version);
  return saver.problem === null ? opened : p.version;
}
