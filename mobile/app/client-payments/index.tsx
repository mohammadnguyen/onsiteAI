import { useTranslation } from 'react-i18next';

import { CLIENT_PAYMENTS } from '../../src/clientPayments/area';
import { OpenPayments } from '../../src/clientPayments/OpenPayments';
import { useOpenPayments } from '../../src/clientPayments/queries';
import { Page, Read } from '../../src/money/Page';
import { RemindMe } from '../../src/reminders/RemindMe';

/** What clients still have to pay, over all Jobs (DEC-CLIENT-PAY-001). */
export default function ClientPaymentsScreen() {
  const { t } = useTranslation();
  const q = useOpenPayments();
  return (
    <Page title={t('clientPayments.title')} fallback="/(tabs)/home" onRefresh={q.refetch}>
      <Read area={CLIENT_PAYMENTS} q={q}>
        {(open) => (
          <>
            <OpenPayments open={open} />
            <RemindMe kind="clientPayments" />
          </>
        )}
      </Read>
    </Page>
  );
}
