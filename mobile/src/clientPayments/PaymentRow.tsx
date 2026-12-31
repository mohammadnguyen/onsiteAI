import type { ReactNode } from 'react';

import type { ClientPayment } from '../api/clientPayments';
import { money } from '../money/amounts';
import { ListRow } from '../money/ListRow';

/** One payment in a list. */
export function PaymentRow({
  p,
  amount,
  ...rest
}: {
  p: ClientPayment;
  title: string;
  details: string[];
  amount: string;
  badge?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <ListRow
      {...rest}
      href={`/client-payments/${p.client_payment_id}`}
      amount={money(amount)}
      openTestID={`payment:${p.client_payment_id}`}
    />
  );
}
