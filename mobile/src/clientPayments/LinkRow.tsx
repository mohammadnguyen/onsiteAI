import { Pressable, StyleSheet, Text } from 'react-native';
import { router } from 'expo-router';

import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';

/** A plain way to another page. */
export function LinkRow({ label, href, testID }: { label: string; href: string; testID: string }) {
  const s = useScaledStyles(base);
  return (
    <Pressable
      style={({ pressed }) => [s.row, pressed ? s.pressed : null]}
      onPress={() => router.navigate(href as never)}
      accessibilityRole="button"
      testID={testID}
    >
      <Text style={s.label}>{label}</Text>
      <Text style={s.chevron}>{'›'}</Text>
    </Pressable>
  );
}

const base = StyleSheet.create({
  row: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: tokens.surface,
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  pressed: { opacity: 0.8 },
  label: { flex: 1, fontSize: 14.5, fontWeight: '600', color: tokens.ink },
  chevron: { fontSize: 18, color: tokens.ink3 },
});
