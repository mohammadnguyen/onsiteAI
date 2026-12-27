import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { tokens } from '../ui/tokens';

/**
 * That the last read failed, so what is shown may be out of date: an entry can
 * have been corrected, withdrawn or put on a job since - also by a change of
 * the reader's own that got no answer. It offers to read again, and sends
 * nothing.
 */
export function NotRefreshed({
  q,
  message,
  action = 'siteLog.detail.refresh',
  testID,
}: {
  /** The read that failed: of one entry, or of a list. */
  q: { isFetching: boolean; refetch: () => unknown };
  /** What may be out of date, as an i18n key. */
  message: string;
  /** What the button says, as an i18n key. */
  action?: string;
  testID: string;
}) {
  const { t } = useTranslation();
  return (
    <View style={s.box} testID={testID}>
      <Text style={s.text}>{t(message)}</Text>
      <Pressable
        onPress={() => void q.refetch()}
        disabled={q.isFetching}
        accessibilityRole="button"
        hitSlop={8}
        testID={`${testID}-refresh`}
      >
        <Text style={[s.link, q.isFetching ? s.dim : null]}>{t(action)}</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  box: {
    gap: 6,
    backgroundColor: tokens.warnBg,
    borderColor: tokens.warnBorder,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
  },
  text: { color: tokens.warnMid },
  link: { color: tokens.primary, fontWeight: '600', fontSize: 15 },
  dim: { opacity: 0.4 },
});
