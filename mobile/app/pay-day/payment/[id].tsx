import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Page, Read } from '../../../src/money/Page';
import { shownOf } from '../../../src/money/refusals';
import { PAY_DAY } from '../../../src/payDay/area';
import { PaymentRecord } from '../../../src/payDay/PaymentRecord';
import { useWorkerPayment } from '../../../src/payDay/queries';

export default function WorkerPaymentScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useWorkerPayment(id ?? null);
  return (
    <Page
      title={shownOf(q)?.worker.display_name ?? t('payDay.one')}
      fallback="/pay-day"
      onRefresh={q.refetch}
    >
      <Read area={PAY_DAY} q={q}>{(p) => <PaymentRecord p={p} />}</Read>
    </Page>
  );
}
