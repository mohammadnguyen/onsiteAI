import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { CLIENT_PAYMENTS } from '../../../src/clientPayments/area';
import { PaymentDetails } from '../../../src/clientPayments/PaymentDetails';
import { usePayment } from '../../../src/clientPayments/queries';
import { Page, Read } from '../../../src/money/Page';
import { shownOf } from '../../../src/money/refusals';

export default function ClientPaymentScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = usePayment(id ?? null);
  return (
    <Page
      title={shownOf(q)?.name ?? t('clientPayments.one')}
      fallback="/client-payments"
      onRefresh={q.refetch}
    >
      <Read area={CLIENT_PAYMENTS} q={q}>{(p) => <PaymentDetails p={p} />}</Read>
    </Page>
  );
}
