import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';

/** A heading, and what stands under it. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  const s = useScaledStyles(base);
  return (
    <View style={s.section}>
      <Text style={s.title}>{title}</Text>
      {children}
    </View>
  );
}

const base = StyleSheet.create({
  section: { gap: 8 },
  title: { marginTop: 4, fontSize: 13, fontWeight: '700', color: tokens.ink2 },
});
