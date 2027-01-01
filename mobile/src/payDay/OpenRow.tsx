import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import type { PayDayLine } from '../api/payDay';
import { ActionButton } from '../money/ActionButton';
import { money } from '../money/amounts';
import { ListRow } from '../money/ListRow';
import { StatusBadge } from '../ui/kit';
import { useToday } from '../util/useToday';
import { hasAmount } from './rules';
import { madeOf, paidBefore, whoIs } from './wording';

/** A worker with attendance that no payment covers. The button opens the page
 * that records one; it records nothing itself. */
export function OpenRow({ line, dayHours }: { line: PayDayLine; dayHours: string }) {
  const { t } = useTranslation();
  const today = useToday();
  const { worker, cost } = line;
  const href = `/pay-day/worker/${worker.worker_id}`;
  const once = paidBefore(line, today, t);
  const lookAt =
    once !== null ? 'payDay.badge.paid_before' : cost === null ? 'payDay.badge.no_rate' : null;
  return (
    <ListRow
      href={href}
      title={worker.display_name}
      details={[
        ...whoIs(worker, t),
        ...madeOf(line, dayHours, today, t),
        ...(once === null ? [] : [once]),
      ]}
      amount={cost === null ? '$ —' : money(cost)}
      badge={lookAt === null ? null : <StatusBadge status="pending" label={t(lookAt)} />}
      openTestID={`line:${worker.worker_id}`}
    >
      <ActionButton
        label={t(hasAmount(line) ? 'payDay.action.paid' : 'payDay.action.enter_amount')}
        onPress={() => router.navigate(href as never)}
        testID={`pay:${worker.worker_id}`}
      />
    </ListRow>
  );
}
