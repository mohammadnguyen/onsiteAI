import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { PayList } from '../api/payDay';
import { money } from '../money/amounts';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { formatDayShort, formatTodayLine } from '../util/dates';
import { useToday } from '../util/useToday';

/**
 * Which pay day this is, and how far it is. Two sums and never one: what is
 * open is worked out from the attendance, what was paid is what the builder
 * entered. Neither says what anybody is owed.
 */
export function ListCard({ list }: { list: PayList }) {
  const s = useScaledStyles(base);
  const { t, i18n } = useTranslation();
  const today = useToday();
  const { open, paid } = list;
  const withoutAmount = open.filter((line) => line.cost === null).length;
  return (
    <View style={s.card} testID="pay-list">
      <Text style={s.title}>
        {t(list.pay_day === today ? 'payDay.list.today' : 'payDay.list.title', {
          day: formatTodayLine(list.pay_day, i18n.language),
        })}
      </Text>
      <Text style={s.period}>
        {t('payDay.list.period', {
          first: formatDayShort(list.first_day, today),
          last: formatDayShort(list.last_day, today),
        })}
      </Text>
      {open.length > 0 ? (
        <Sum
          label={t('payDay.list.open', { count: open.length })}
          amount={withoutAmount === open.length ? '$ —' : money(list.open_cost)}
        />
      ) : null}
      {withoutAmount > 0 ? (
        <Text style={s.note}>{t('payDay.list.no_amount', { count: withoutAmount })}</Text>
      ) : null}
      {paid.length > 0 ? (
        <Sum
          label={t('payDay.list.paid', { count: paid.length })}
          amount={money(list.paid_amount)}
        />
      ) : null}
      {open.length === 0 ? (
        <Text style={s.note} testID="pay-list-empty">
          {t(paid.length > 0 ? 'payDay.list.done' : 'payDay.list.none')}
        </Text>
      ) : null}
    </View>
  );
}

function Sum({ label, amount }: { label: string; amount: string }) {
  const s = useScaledStyles(base);
  return (
    <View style={s.sum}>
      <Text style={s.label}>{label}</Text>
      <Text style={s.amount}>{amount}</Text>
    </View>
  );
}

const base = StyleSheet.create({
  card: {
    backgroundColor: tokens.surface,
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 18,
    padding: 14,
    gap: 6,
  },
  title: { fontSize: 16.5, fontWeight: '700', color: tokens.ink },
  period: { fontSize: 13, color: tokens.ink3, fontVariant: ['tabular-nums'] },
  // An amount that needs more room goes below its label instead of being cut.
  sum: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 8 },
  label: { flexGrow: 1, fontSize: 14, color: tokens.ink2 },
  amount: {
    fontSize: 18,
    fontWeight: '800',
    color: tokens.ink,
    fontVariant: ['tabular-nums'],
  },
  note: { fontSize: 13, color: tokens.ink3 },
});
