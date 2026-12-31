import { useTranslation } from 'react-i18next';

import type { ClientPayment } from '../api/clientPayments';
import { StatusBadge } from '../ui/kit';
import { daysBetweenISO } from '../util/dates';
import { stageOf } from './rules';

/** What stands out about a payment: received in full, or late. */
export function StageBadge({ p, today }: { p: ClientPayment; today: string }) {
  const { t } = useTranslation();
  const stage = stageOf(p, today);
  if (stage === 'received') {
    return <StatusBadge status="reviewed" label={t('clientPayments.badge.received')} />;
  }
  if (stage === 'overdue' && p.due_on !== null) {
    const count = daysBetweenISO(p.due_on, today);
    return <StatusBadge status="pending" label={t('clientPayments.badge.overdue', { count })} />;
  }
  return null;
}
