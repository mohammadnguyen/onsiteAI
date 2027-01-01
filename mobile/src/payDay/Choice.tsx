import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';

/** One out of a few, each a sentence of its own. */
export function Choice<T extends string>({
  options,
  value,
  onChange,
  disabled,
  testID,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  disabled: boolean;
  testID: string;
}) {
  const s = useScaledStyles(base);
  return (
    <View style={[s.card, disabled ? s.dim : null]} accessibilityRole="radiogroup">
      {options.map((option) => {
        const on = option.value === value;
        return (
          <Pressable
            key={option.value}
            style={s.row}
            onPress={() => onChange(option.value)}
            disabled={disabled}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled }}
            testID={`${testID}:${option.value}`}
          >
            <View style={[s.ring, on ? s.ringOn : null]}>{on ? <View style={s.dot} /> : null}</View>
            <Text style={s.label}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const base = StyleSheet.create({
  card: {
    backgroundColor: tokens.surface,
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  dim: { opacity: 0.6 },
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  ring: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: tokens.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringOn: { borderColor: tokens.primary },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: tokens.primary },
  label: { flex: 1, fontSize: 14.5, color: tokens.ink },
});
