import { Pressable, StyleSheet, Text } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { useNoJobEntries } from './useNoJobEntries';

/**
 * The way to the entries without a job (PRODUCT.md, "Entries without a Job"),
 * on "My site log". Only for an admin, who is given everybody's; anybody else
 * has their own in the list right below it.
 *
 * The number is there only while it is known: a wrong one would say that
 * nothing is left to do.
 */
export function NoJobLine() {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  const { q, rows } = useNoJobEntries();
  const known = q.data !== undefined && !q.isRefetchError;
  const count = known ? `${rows.length}${q.hasNextPage ? '+' : ''} ` : '';
  return (
    <Pressable
      style={({ pressed }) => [s.line, pressed && s.pressed]}
      onPress={() => router.navigate('/site-log/no-job' as never)}
      accessibilityRole="button"
      testID="no-job-line"
    >
      <Text style={s.label}>{t('siteLog.no_job.line')}</Text>
      <Text style={s.count}>{`${count}\u203A`}</Text>
    </Pressable>
  );
}

const base = StyleSheet.create({
  line: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 16,
    marginBottom: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 12,
    backgroundColor: tokens.surface,
  },
  pressed: { opacity: 0.6 },
  label: { flex: 1, fontSize: 15, fontWeight: '600', color: tokens.ink },
  count: {
    fontSize: 15,
    fontWeight: '600',
    color: tokens.primary,
    fontVariant: ['tabular-nums'],
  },
});
