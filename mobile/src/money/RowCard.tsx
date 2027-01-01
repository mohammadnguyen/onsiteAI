import { Children, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';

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

const base = StyleSheet.create({
  card: {
    backgroundColor: tokens.surface,
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 18,
    paddingHorizontal: 14,
  },
  divided: { borderTopWidth: 1, borderTopColor: tokens.lineSoft },
});
