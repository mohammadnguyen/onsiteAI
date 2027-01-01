import { useTranslation } from 'react-i18next';

import type { WorkerPayment } from '../api/payDay';
import { money } from '../money/amounts';
import { ListRow } from '../money/ListRow';
import { StatusBadge } from '../ui/kit';
import { formatDayShort } from '../util/dates';
import { useToday } from '../util/useToday';
import { whoIs, work } from './wording';

/** What was recorded for one worker. */
export function PaidRow({ p }: { p: WorkerPayment }) {
  const { t } = useTranslation();
  const details = [...whoIs(p.worker, t), work(p, t)];
  return (
    <ListRow
      href={`/pay-day/payment/${p.worker_payment_id}`}
      title={p.worker.display_name}
      details={p.changed ? [...details, t('payDay.line.changed')] : details}
      amount={money(p.amount)}
      undone={p.taken_back_at !== null}
      badge={<PaidBadge p={p} />}
      openTestID={`paid:${p.worker_payment_id}`}
    />
  );
}

export function PaidBadge({ p }: { p: WorkerPayment }) {
  const { t } = useTranslation();
  const day = formatDayShort(p.paid_on, useToday());
  return p.taken_back_at === null ? (
    <StatusBadge status="reviewed" label={t('payDay.badge.paid', { day })} />
  ) : (
    <StatusBadge status="taken_back" label={t('payDay.badge.taken_back')} />
  );
}
