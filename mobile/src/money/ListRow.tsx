import { Children, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';

import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';

/**
 * One line of a list. A tap opens its page. Its buttons stand below and not
 * inside what is tapped, or a screen reader could not reach them.
 */
export function ListRow({
  href,
  title,
  details,
  amount,
  undone,
  badge,
  openTestID,
  children,
}: {
  href: string;
  title: string;
  details: string[];
  /** As it is to be shown. */
  amount: string;
  /** Taken back since: it no longer counts. */
  undone?: boolean;
  badge?: ReactNode;
  /** Of what is tapped, without the buttons below it. */
  openTestID: string;
  children?: ReactNode;
}) {
  const s = useScaledStyles(base);
  const buttons = Children.toArray(children);
  return (
    <View style={s.row}>
      <Pressable
        style={({ pressed }) => [s.open, pressed ? s.pressed : null]}
        // navigate, not push: a double tap must not open it twice.
        onPress={() => router.navigate(href as never)}
        accessibilityRole="button"
        testID={openTestID}
      >
        <View style={s.main}>
          {/* Never cut: what tells two rows apart can stand at the end. */}
          <Text style={s.title}>{title}</Text>
          {details.map((line) => (
            <Text key={line} style={s.detail}>
              {line}
            </Text>
          ))}
        </View>
        <View style={s.side}>
          <Text style={[s.amount, undone ? s.undone : null]}>{amount}</Text>
          {badge}
        </View>
      </Pressable>
      {buttons.length > 0 ? <View style={s.buttons}>{buttons}</View> : null}
    </View>
  );
}

const base = StyleSheet.create({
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
  undone: { color: tokens.muted, textDecorationLine: 'line-through' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 },
});
