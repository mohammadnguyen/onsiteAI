import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Page, Read } from '../../../src/clientPayments/Page';
import { PaymentDetails } from '../../../src/clientPayments/PaymentDetails';
import { usePayment } from '../../../src/clientPayments/queries';
import { shownOf } from '../../../src/clientPayments/refusals';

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
      <Read q={q}>{(p) => <PaymentDetails p={p} />}</Read>
    </Page>
  );
}
