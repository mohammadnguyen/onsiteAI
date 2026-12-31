import { Children, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';

import type { ClientPayment } from '../api/clientPayments';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { money } from './amounts';

/** A card of rows, with a line between them. */
export function RowCard({ children }: { children: ReactNode }) {
  const s = useScaledStyles(base);
  return (
    <View style={s.card}>
      {Children.toArray(children).map((row, i) => (
        <View key={i} style={i > 0 ? s.divided : null}>
          {row}
        </View>
      ))}
    </View>
  );
}

/**
 * One payment in a list. A tap opens it. Its buttons stand below and not
 * inside what is tapped, or a screen reader could not reach them.
 */
export function PaymentRow({
  p,
  title,
  details,
  amount,
  badge,
  children,
}: {
  p: ClientPayment;
  title: string;
  details: string[];
  amount: string;
  badge?: ReactNode;
  children?: ReactNode;
}) {
  const s = useScaledStyles(base);
  const buttons = Children.toArray(children);
  return (
    <View style={s.row}>
      <Pressable
        style={({ pressed }) => [s.open, pressed ? s.pressed : null]}
        // navigate, not push: a double tap must not open it twice.
        onPress={() => router.navigate(`/client-payments/${p.client_payment_id}` as never)}
        accessibilityRole="button"
        testID={`payment:${p.client_payment_id}`}
      >
        <View style={s.main}>
          {/* Never cut: the name of the payment stands at the end. */}
          <Text style={s.title}>{title}</Text>
          {details.map((line) => (
            <Text key={line} style={s.detail}>
              {line}
            </Text>
          ))}
        </View>
        <View style={s.side}>
          <Text style={s.amount}>{money(amount)}</Text>
          {badge}
        </View>
      </Pressable>
      {buttons.length > 0 ? <View style={s.buttons}>{buttons}</View> : null}
    </View>
  );
}

const base = StyleSheet.create({
  card: {
    backgroundColor: tokens.surface,
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 18,
    paddingHorizontal: 14,
  },
  divided: { borderTopWidth: 1, borderTopColor: tokens.lineSoft },
  row: { paddingVertical: 12, gap: 8 },
  open: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12 },
  pressed: { opacity: 0.6 },
  main: { flex: 1, gap: 2 },
  title: { fontSize: 15.5, fontWeight: '700', color: tokens.ink },
  detail: { fontSize: 13, color: tokens.ink3, fontVariant: ['tabular-nums'] },
  side: { alignItems: 'flex-end', gap: 5 },
  amount: {
    fontSize: 15.5,
    fontWeight: '700',
    color: tokens.ink,
    fontVariant: ['tabular-nums'],
  },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 },
});
