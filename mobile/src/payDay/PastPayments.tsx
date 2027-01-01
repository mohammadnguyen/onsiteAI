import { useTranslation } from 'react-i18next';

import type { WorkerPayment } from '../api/payDay';
import { ActionButton } from '../money/ActionButton';
import { Note } from '../money/Page';
import { RowCard } from '../money/RowCard';
import { Section } from '../money/Section';
import { formatNamedDay } from '../util/dates';
import { useToday } from '../util/useToday';
import { PaidRow } from './PaidRow';

/** What was recorded, one pay day after the other, the newest first. What was
 * taken back stays, crossed out. */
export function PastPayments({
  payments,
  more,
  loading,
  onMore,
}: {
  payments: WorkerPayment[];
  /** There are older ones to be read. */
  more: boolean;
  /** They are on their way. */
  loading: boolean;
  onMore: () => void;
}) {
  const { t, i18n } = useTranslation();
  const today = useToday();
  const days = new Map<string, WorkerPayment[]>();
  for (const p of payments) days.set(p.pay_day, [...(days.get(p.pay_day) ?? []), p]);
  if (payments.length === 0) return <Note testID="past-none">{t('payDay.past.none')}</Note>;
  return (
    <>
      {[...days].map(([day, paid]) => (
        <Section
          key={day}
          title={t('payDay.list.title', { day: formatNamedDay(day, today, i18n.language) })}
        >
          <RowCard>
            {paid.map((p) => (
              <PaidRow key={p.worker_payment_id} p={p} />
            ))}
          </RowCard>
        </Section>
      ))}
      {more ? (
        <ActionButton
          label={loading ? t('common.loading') : t('payDay.action.older')}
          onPress={onMore}
          wide
          disabled={loading}
          testID="past-more"
        />
      ) : null}
    </>
  );
}
