import { useTranslation } from 'react-i18next';

import { HomeLine } from '../money/HomeLine';
import { notOffered, shownOf } from '../money/refusals';
import { useToday } from '../util/useToday';
import { CLIENT_PAYMENTS } from './area';
import { useOpenPayments } from './queries';
import { byStage } from './rules';

/**
 * Home, for the builder: how many payments are overdue, and how many might
 * be asked for by now, which is a question and not a finding
 * (DEC-CLIENT-PAY-001). The caller mounts it for admins only.
 *
 * Nothing while there is neither. When they could not be read it says so: no
 * line at all would read as "nothing is overdue".
 */
export function HomePaymentsCard() {
  const { t } = useTranslation();
  const q = useOpenPayments();
  const { overdue, question } = byStage(shownOf(q)?.payments ?? [], useToday());
  if (notOffered(CLIENT_PAYMENTS, q.error)) return null;

  const parts: string[] = [];
  if (overdue.length > 0) {
    parts.push(t('clientPayments.home.overdue', { count: overdue.length }));
  }
  if (question.length > 0) {
    parts.push(t('clientPayments.home.question', { count: question.length }));
  }
  if (q.isError) parts.push(t('money.unread'));
  if (parts.length === 0) return null;
  return (
    <HomeLine
      text={t('clientPayments.home.line', { parts: parts.join(' · ') })}
      late={overdue.length > 0}
      href="/client-payments"
      testID="home-payments"
    />
  );
}
