import { useTranslation } from 'react-i18next';

import { Page, Read } from '../../src/money/Page';
import { PAY_DAY } from '../../src/payDay/area';
import { Overview } from '../../src/payDay/Overview';
import { usePayDay } from '../../src/payDay/queries';

/** Who is to be paid on pay day, and who was marked as paid (DEC-PAYDAY-001). */
export default function PayDayScreen() {
  const { t } = useTranslation();
  const q = usePayDay();
  return (
    <Page title={t('payDay.title')} fallback="/(tabs)/labour" onRefresh={q.refetch}>
      <Read area={PAY_DAY} q={q}>{(now) => <Overview now={now} />}</Read>
    </Page>
  );
}
