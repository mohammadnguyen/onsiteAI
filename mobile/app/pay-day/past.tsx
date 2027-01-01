import { useTranslation } from 'react-i18next';

import { Page, Read } from '../../src/money/Page';
import { PAY_DAY } from '../../src/payDay/area';
import { PastPayments } from '../../src/payDay/PastPayments';
import { usePastPayments } from '../../src/payDay/queries';

export default function PastPayDaysScreen() {
  const { t } = useTranslation();
  const { q, next } = usePastPayments();
  return (
    <Page title={t('payDay.past.title')} fallback="/pay-day" onRefresh={q.refetch}>
      <Read area={PAY_DAY} q={q}>
        {({ pages }) => (
          <PastPayments
            payments={pages.flatMap((page) => page.payments)}
            more={q.hasNextPage}
            loading={next.waiting || q.isFetchingNextPage}
            onMore={next.loadMore}
          />
        )}
      </Read>
    </Page>
  );
}
