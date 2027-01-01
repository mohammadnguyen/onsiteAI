import { useTranslation } from 'react-i18next';

import { HomeLine } from '../money/HomeLine';
import { notOffered, shownOf } from '../money/refusals';
import { formatNamedDay } from '../util/dates';
import { useToday } from '../util/useToday';
import { PAY_DAY } from './area';
import { usePayDay } from './queries';

/**
 * Home, for the builder: from pay day on, how many workers are still on its
 * list, until there is none (DEC-PAYDAY-001). The caller mounts it for admins
 * only.
 *
 * When the list could not be read it says so, unless it is known that pay day
 * is not in use: no line at all would read as "everybody is done".
 */
export function HomePayDayCard() {
  const { t, i18n } = useTranslation();
  const today = useToday();
  const q = usePayDay();
  const now = shownOf(q);
  if (notOffered(PAY_DAY, q.error)) return null;

  const list = now?.list ?? null;
  const parts: string[] = [];
  const isDue = list !== null && list.pay_day <= today && list.open.length > 0;
  const late = isDue && list.pay_day < today;
  if (isDue) {
    parts.push(
      t(late ? 'payDay.home.late' : 'payDay.home.today', {
        count: list.open.length,
        day: formatNamedDay(list.pay_day, today, i18n.language),
      }),
    );
  }
  if (q.isError && (now === undefined || list !== null)) parts.push(t('money.unread'));
  if (parts.length === 0) return null;
  return (
    <HomeLine
      text={t('payDay.home.line', { parts: parts.join(' · ') })}
      late={late}
      href="/pay-day"
      testID="home-pay-day"
    />
  );
}
