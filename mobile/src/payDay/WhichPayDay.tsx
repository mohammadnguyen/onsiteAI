import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { PayList } from '../api/payDay';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { formatDayShort, formatTodayLine } from '../util/dates';
import { useToday } from '../util/useToday';

/**
 * Which pay day a list is for, and which days it pays. This stands above
 * everything that records a payment: two lists that follow each other have the
 * same names on them.
 */
export function WhichPayDay({ list }: { list: PayList }) {
  const s = useScaledStyles(base);
  const { t, i18n } = useTranslation();
  const today = useToday();
  return (
    <View style={s.which} testID="pay-which">
      <Text style={s.title}>
        {t(list.pay_day === today ? 'payDay.list.today' : 'payDay.list.title', {
          day: formatTodayLine(list.pay_day, i18n.language),
        })}
      </Text>
      <Text style={s.small}>
        {t('payDay.list.period', {
          first: formatDayShort(list.first_day, today),
          last: formatDayShort(list.last_day, today),
        })}
      </Text>
      {list.pay_day > today && list.open.length > 0 ? (
        <Text style={s.small}>{t('payDay.list.early')}</Text>
      ) : null}
    </View>
  );
}

const base = StyleSheet.create({
  which: { gap: 4 },
  title: { fontSize: 16.5, fontWeight: '700', color: tokens.ink },
  small: { fontSize: 13, color: tokens.ink3, fontVariant: ['tabular-nums'] },
});
