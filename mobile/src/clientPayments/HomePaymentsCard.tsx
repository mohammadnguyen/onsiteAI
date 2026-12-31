import { Pressable, StyleSheet, Text } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { notOffered, shownOf } from '../money/refusals';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { useToday } from '../util/useToday';
import { CLIENT_PAYMENTS } from './area';
import { useOpenPayments } from './queries';
import { byStage } from './rules';

/**
 * Home, for the builder: how many payments are overdue, and how many might
 * be asked for by now, which is a question and not a finding
 * (DEC-CLIENT-PAY-001). The caller mounts it for admins only.
 *
 * Nothing while there is neither. When they could not be read it says so: no
 * line at all would read as "nothing is overdue".
 */
export function HomePaymentsCard() {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  const q = useOpenPayments();
  const { overdue, question } = byStage(shownOf(q)?.payments ?? [], useToday());
  if (notOffered(CLIENT_PAYMENTS, q.error)) return null;

  const parts: string[] = [];
  if (overdue.length > 0) {
    parts.push(t('clientPayments.home.overdue', { count: overdue.length }));
  }
  if (question.length > 0) {
    parts.push(t('clientPayments.home.question', { count: question.length }));
  }
  if (q.isError) parts.push(t('clientPayments.home.unread'));
  if (parts.length === 0) return null;

  const late = overdue.length > 0;
  return (
    <Pressable
      style={({ pressed }) => [s.card, late ? s.late : null, pressed ? s.pressed : null]}
      onPress={() => router.navigate('/client-payments' as never)}
      accessibilityRole="button"
      testID="home-payments"
    >
      <Text style={[s.text, late ? s.lateText : null]}>
        {t('clientPayments.home.line', { parts: parts.join(' · ') })}
      </Text>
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
