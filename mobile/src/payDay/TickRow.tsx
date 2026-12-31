import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { PayDayLine } from '../api/payDay';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { useToday } from '../util/useToday';
import { madeOf, whoIs } from './wording';

/** One of several who were paid. */
export function TickRow({
  line,
  amount,
  dayHours,
  ticked,
  onToggle,
  disabled,
}: {
  line: PayDayLine;
  amount: string;
  dayHours: string;
  ticked: boolean;
  onToggle: () => void;
  disabled: boolean;
}) {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  const today = useToday();
  const { worker } = line;
  return (
    <Pressable
      style={[s.row, disabled ? s.dim : null]}
      onPress={onToggle}
      disabled={disabled}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: ticked, disabled }}
      testID={`tick:${worker.worker_id}`}
    >
      <View style={[s.box, ticked ? s.boxTicked : null]}>
        {ticked ? <Text style={s.mark}>{'✓'}</Text> : null}
      </View>
      <View style={s.main}>
        <Text style={s.name}>{worker.display_name}</Text>
        {[...whoIs(worker, t), ...madeOf(line, dayHours, today, t)].map((detail) => (
          <Text key={detail} style={s.detail}>
            {detail}
          </Text>
        ))}
      </View>
      <Text style={[s.amount, ticked ? null : s.left]}>{amount}</Text>
    </Pressable>
  );
}

const base = StyleSheet.create({
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  dim: { opacity: 0.6 },
  // As on the attendance screen: the tick is what one does here.
  box: {
    width: 24,
    height: 24,
    borderWidth: 1.5,
    borderColor: tokens.line,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxTicked: { backgroundColor: tokens.primary, borderColor: tokens.primary },
  mark: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  main: { flex: 1, gap: 2 },
  name: { fontSize: 15.5, fontWeight: '700', color: tokens.ink },
  detail: { fontSize: 13, color: tokens.ink3, fontVariant: ['tabular-nums'] },
  amount: {
    fontSize: 15.5,
    fontWeight: '700',
    color: tokens.ink,
    fontVariant: ['tabular-nums'],
  },
  left: { color: tokens.muted },
});
