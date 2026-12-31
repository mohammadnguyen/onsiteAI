import { Pressable, StyleSheet, Text } from 'react-native';
import { router } from 'expo-router';

import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';

/** One line on Home that opens a page; amber when something is late. */
export function HomeLine({
  text,
  late,
  href,
  testID,
}: {
  text: string;
  late: boolean;
  href: string;
  testID: string;
}) {
  const s = useScaledStyles(base);
  return (
    <Pressable
      style={({ pressed }) => [s.card, late ? s.late : null, pressed ? s.pressed : null]}
      onPress={() => router.navigate(href as never)}
      accessibilityRole="button"
      testID={testID}
    >
      <Text style={[s.text, late ? s.lateText : null]}>{text}</Text>
      <Text style={[s.chevron, late ? s.lateText : null]}>{'›'}</Text>
    </Pressable>
  );
}

const base = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: tokens.surface,
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  late: { backgroundColor: tokens.warnBg, borderColor: tokens.warnBorder },
  pressed: { opacity: 0.8 },
  text: { flex: 1, fontSize: 14.5, fontWeight: '600', color: tokens.ink },
  chevron: { fontSize: 18, color: tokens.ink3 },
  lateText: { color: tokens.warn },
});
