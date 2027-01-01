import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { JobClientPayments } from '../api/clientPayments';
import { centsOf, money } from '../money/amounts';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';

/**
 * How far a Job's payments are: received, asked for and still open, not
 * asked for yet. The bar is the sum of the list, never the contract price:
 * the two need not agree, and the app gives no verdict on that.
 */
export function Figures({ plan }: { plan: JobClientPayments }) {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  const parts = [
    { key: 'received', amount: plan.received, colour: tokens.okFill },
    { key: 'waiting', amount: plan.waiting, colour: tokens.warnFill },
    { key: 'not_asked', amount: plan.not_asked, colour: tokens.disabled },
  ];
  return (
    <View style={s.wrap}>
      <View style={s.bar}>
        {parts.map((part) => (
          <View
            key={part.key}
            style={{ flex: centsOf(part.amount), backgroundColor: part.colour }}
          />
        ))}
      </View>
      <View style={s.figures}>
        {parts.map((part) => (
          <View key={part.key} style={s.figure}>
            <Text style={s.label}>{t(`clientPayments.figure.${part.key}`)}</Text>
            <Text style={s.value} testID={`figure:${part.key}`}>
              {money(part.amount)}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const base = StyleSheet.create({
  wrap: { gap: 10 },
  bar: {
    flexDirection: 'row',
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: tokens.barTrack,
  },
  // A third each. An amount that needs more room takes it and moves the next
  // figure down: a sum with its end cut off would be a wrong one.
  figures: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 8, rowGap: 6 },
  figure: { flexGrow: 1, minWidth: '31%', gap: 2 },
  label: { fontSize: 12, color: tokens.ink2 },
  value: {
    fontSize: 15.5,
    fontWeight: '700',
    color: tokens.ink,
    fontVariant: ['tabular-nums'],
  },
});
