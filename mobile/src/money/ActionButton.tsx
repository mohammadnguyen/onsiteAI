import { Pressable, StyleSheet, Text } from 'react-native';

import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';

/**
 * A button beside or below what it is about. Tonal, unless it is `solid`: the one
 * thing to do next on this screen (src/ui/kit.tsx), or `danger`: it undoes
 * something that was recorded.
 */
export function ActionButton({
  label,
  onPress,
  kind,
  wide,
  disabled,
  testID,
}: {
  label: string;
  onPress: () => void;
  kind?: 'solid' | 'danger';
  wide?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  const s = useScaledStyles(base);
  const colours = COLOURS[kind ?? 'tonal'];
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => [
        s.button,
        wide ? s.wide : null,
        { backgroundColor: colours.fill, borderColor: colours.border },
        pressed || disabled ? s.dim : null,
      ]}
      testID={testID}
    >
      <Text style={[s.label, { color: colours.text }]}>{label}</Text>
    </Pressable>
  );
}

const COLOURS = {
  tonal: { fill: tokens.sel, border: tokens.selBorder, text: tokens.selText },
  solid: { fill: tokens.primary, border: tokens.primary, text: '#ffffff' },
  danger: { fill: tokens.surface, border: tokens.badBorder, text: tokens.bad },
};

const base = StyleSheet.create({
  button: {
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  wide: { minHeight: 46 },
  dim: { opacity: 0.5 },
  label: { fontSize: 14, fontWeight: '700', textAlign: 'center' },
});
