import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import type { PayDay, PayList } from '../api/payDay';
import { ActionButton } from '../money/ActionButton';
import { money } from '../money/amounts';
import { LinkRow } from '../money/LinkRow';
import { Note } from '../money/Page';
import { RowCard } from '../money/RowCard';
import { Section } from '../money/Section';
import { formatDayShort, formatNamedDay } from '../util/dates';
import { useToday } from '../util/useToday';
import { ListCard } from './ListCard';
import { OpenRow } from './OpenRow';
import { PaidRow } from './PaidRow';
import { canBePaidTogether } from './rules';
import { namesOf } from './wording';

const SETTINGS = '/pay-day/settings';

/** Pay day: the list that is up, or why there is none (DEC-PAYDAY-001). */
export function Overview({ now }: { now: PayDay }) {
  const { t, i18n } = useTranslation();
  const today = useToday();
  const { settings, list, before, left_out: leftOut } = now;

  if (settings === null) {
    return (
      <>
        <Note testID="pay-day-intro">{t('payDay.intro')}</Note>
        <Note>{t('payDay.note')}</Note>
        <ToSettings label={t('payDay.set_up')} />
      </>
    );
  }
  const past = (
    <LinkRow
      label={
        before === null
          ? t('payDay.past.title')
          : t('payDay.last', {
              day: formatNamedDay(before.pay_day, today, i18n.language),
              count: before.people,
              amount: money(before.amount),
            })
      }
      href="/pay-day/past"
      testID="pay-day-past"
    />
  );
  if (list === null) {
    return (
      <>
        <Note testID="pay-day-off">{t('payDay.is_off')}</Note>
        <ToSettings label={t('payDay.turn_on')} />
        {past}
      </>
    );
  }
  // While its pay day is still to come, what was recorded last comes first:
  // the same names are on this list again, and it would read as "not saved".
  const pastFirst = before !== null && list.pay_day > today;
  return (
    <>
      {pastFirst ? past : null}
      <List list={list} />
      {pastFirst ? null : past}
      {before === null ? (
        <Note testID="pay-day-from">
          {t('payDay.counted_from', { day: formatDayShort(settings.counted_from, today) })}
        </Note>
      ) : null}
      {leftOut.length > 0 ? (
        <Note testID="pay-day-left-out">
          {t('payDay.left_out', { names: namesOf(leftOut, t) })}
        </Note>
      ) : null}
      <Note>{t('payDay.note')}</Note>
      <LinkRow label={t('payDay.settings.title')} href={SETTINGS} testID="pay-day-settings" />
    </>
  );
}

function ToSettings({ label }: { label: string }) {
  return (
    <ActionButton
      label={label}
      onPress={() => router.navigate(SETTINGS as never)}
      kind="solid"
      wide
      testID="pay-day-settings"
    />
  );
}

function List({ list }: { list: PayList }) {
  const { t } = useTranslation();
  const today = useToday();
  const { open, paid } = list;
  // Its days are not over: more attendance can still come.
  const running = open.length > 0 && today <= list.last_day;
  return (
    <>
      <ListCard list={list} />
      {running ? <Note testID="pay-list-running">{t('payDay.list.still_coming')}</Note> : null}
      {open.length > 0 ? (
        <RowCard>
          {open.map((line) => (
            <OpenRow
              key={line.worker.worker_id}
              line={line}
              dayHours={list.default_day_hours}
            />
          ))}
        </RowCard>
      ) : null}
      {open.filter(canBePaidTogether).length > 1 ? (
        <ActionButton
          label={t('payDay.action.all')}
          onPress={() => router.navigate('/pay-day/all' as never)}
          kind="solid"
          wide
          testID="pay-all"
        />
      ) : null}
      {paid.length > 0 ? (
        <Section title={t('payDay.list.paid_title')}>
          <RowCard>
            {paid.map((p) => (
              <PaidRow key={p.worker_payment_id} p={p} />
            ))}
          </RowCard>
        </Section>
      ) : null}
    </>
  );
}
