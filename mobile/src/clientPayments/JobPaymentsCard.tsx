import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { Figures } from './Figures';
import { Note } from './Page';
import type { useJobPayments } from './queries';
import { notOffered, shownOf } from './refusals';

/** On the Job's page, for the builder: how far its payments are, and the way
 * to them. The caller reads them, because it also has to know whether there
 * are any before it offers to delete the Job. */
export function JobPaymentsCard({
  jobId,
  q,
}: {
  jobId: string;
  q: ReturnType<typeof useJobPayments>;
}) {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  const plan = shownOf(q);
  if (notOffered(q.error) || (plan === undefined && !q.isError)) return null;
  return (
    <Pressable
      style={({ pressed }) => [s.card, pressed ? s.pressed : null]}
      onPress={() => router.navigate(`/jobs/${jobId}/payments` as never)}
      accessibilityRole="button"
      testID="job-payments"
    >
      <View style={s.head}>
        <Text style={s.title}>{t('clientPayments.plan.title')}</Text>
        <Text style={s.chevron}>{'›'}</Text>
      </View>
      {q.isError ? (
        <Note warn testID="job-payments-unread">
          {t(`clientPayments.${plan ? 'not_refreshed' : 'load_failed'}`)}
        </Note>
      ) : null}
      {plan && plan.payments.length > 0 ? <Figures plan={plan} /> : null}
      {plan && plan.payments.length === 0 ? (
        <Note testID="job-payments-empty">{t('clientPayments.plan.prompt')}</Note>
      ) : null}
    </Pressable>
  );
}

const base = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 18,
    padding: 14,
    gap: 8,
    backgroundColor: tokens.surface,
  },
  pressed: { opacity: 0.8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { flex: 1, fontSize: 13.5, fontWeight: '700', color: tokens.ink },
  chevron: { fontSize: 18, color: tokens.ink3 },
});
