import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { CoveredDay, PayDayRecord } from '../api/payDay';
import { money } from '../money/amounts';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { formatNamedDay } from '../util/dates';
import { useToday } from '../util/useToday';
import { workOn } from './wording';

/** One attendance record: the day and the Job, how long, at which rate. On a
 * payment it stands as it was, and below it what became of it since. */
export function WorkedDay({ r, dayHours }: { r: PayDayRecord | CoveredDay; dayHours: string }) {
  const s = useScaledStyles(base);
  const { t, i18n } = useTranslation();
  const today = useToday();
  const since = 'changed' in r && r.changed ? r.now : undefined;
  return (
    <View style={s.day} testID="worked-day">
      <Text style={s.title}>
        {`${formatNamedDay(r.work_date, today, i18n.language)} · ${r.job_name}`}
      </Text>
      <Text style={s.detail}>
        {`${workOn(r, dayHours, t)} · ${
          r.rate === null ? t('payDay.day.no_rate') : t('payDay.day.rate', { rate: money(r.rate) })
        }`}
      </Text>
      {since === undefined ? null : (
        <Text style={s.since}>
          {since === null
            ? t('payDay.day.deleted')
            : t('payDay.day.now', { work: workOn(since, dayHours, t) })}
        </Text>
      )}
    </View>
  );
}

const base = StyleSheet.create({
  day: { paddingVertical: 10, gap: 2 },
  title: { fontSize: 14.5, fontWeight: '600', color: tokens.ink },
  detail: { fontSize: 13, color: tokens.ink3, fontVariant: ['tabular-nums'] },
  since: { fontSize: 13, color: tokens.warnMid, fontVariant: ['tabular-nums'] },
});
