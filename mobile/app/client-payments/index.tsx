import { useTranslation } from 'react-i18next';

import { OpenPayments } from '../../src/clientPayments/OpenPayments';
import { Page, Read } from '../../src/clientPayments/Page';
import { useOpenPayments } from '../../src/clientPayments/queries';

/** What clients still have to pay, over all Jobs (DEC-CLIENT-PAY-001). */
export default function ClientPaymentsScreen() {
  const { t } = useTranslation();
  const q = useOpenPayments();
  return (
    <Page title={t('clientPayments.title')} fallback="/(tabs)/home" onRefresh={q.refetch}>
      <Read q={q}>{(open) => <OpenPayments open={open} />}</Read>
    </Page>
  );
}
