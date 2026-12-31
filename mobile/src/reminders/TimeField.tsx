import { Platform, StyleSheet, Text } from 'react-native';

import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { timeOf } from './plan';

// Required lazily, like the calendar in src/tasks/DueDateField.tsx.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let NativeTimePicker: any = null;
if (Platform.OS === 'ios') {
  NativeTimePicker = require('@react-native-community/datetimepicker').default;
}

function toDate(time: string): Date {
  const [hour, minute] = time.split(':').map(Number);
  return new Date(2000, 0, 1, hour, minute);
}

/** A time of day ("15:00"), as iOS shows and changes one. */
export function TimeField({
  value,
  onChange,
  label,
  pickerTestID,
}: {
  value: string;
  onChange: (time: string) => void;
  label: string;
  pickerTestID: string;
}) {
  const s = useScaledStyles(base);
  if (!NativeTimePicker) return <Text style={s.time}>{value}</Text>;
  return (
    <NativeTimePicker
      value={toDate(value)}
      mode="time"
      display="compact"
      themeVariant="light"
      accessibilityLabel={label}
      onChange={(_event: unknown, picked?: Date) => {
        if (picked) onChange(timeOf(picked));
      }}
      testID={pickerTestID}
    />
  );
}

const base = StyleSheet.create({ time: { fontSize: 14.5, color: tokens.ink } });
