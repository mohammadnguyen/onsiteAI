import { StyleSheet, Text } from 'react-native';

import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';

/** Below the title: which Job this is about. */
export function JobName({ children }: { children: string | undefined }) {
  const s = useScaledStyles(base);
  return children ? <Text style={s.job}>{children}</Text> : null;
}

const base = StyleSheet.create({
  job: { marginTop: -6, fontSize: 15, color: tokens.ink2 },
});
