import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { takeBackWorkerPayment, type WorkerPaymentDetail } from '../api/payDay';
import { money } from '../money/amounts';
import { ChangeButton } from '../money/ChangeButton';
import { Note } from '../money/Page';
import { Recorded } from '../money/Recorded';
import { RowCard } from '../money/RowCard';
import { Section } from '../money/Section';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { formatNamedDay } from '../util/dates';
import { useOneShotBack } from '../util/navigation';
import { useToday } from '../util/useToday';
import { PaidBadge } from './PaidRow';
import { useSavePayDay } from './queries';
import { whoIs, work } from './wording';
import { WorkedDay } from './WorkedDay';

/**
 * What was recorded for one worker, next to the attendance it covers as that
 * was then. Attendance changed since is shown as days and hours; the app does
 * not say that anybody got too much or too little.
 */
export function PaymentRecord({ p }: { p: WorkerPaymentDetail }) {
  const s = useScaledStyles(base);
  const { t, i18n } = useTranslation();
  const today = useToday();
  const back = useOneShotBack('/pay-day' as never);
  const saver = useSavePayDay();
  const undone = p.taken_back_at !== null;
  const facts = [
    ...whoIs(p.worker, t),
    t('payDay.list.title', { day: formatNamedDay(p.pay_day, today, i18n.language) }),
    work(p, t),
    p.attendance_cost === null
      ? t('payDay.payment.no_rate')
      : t('payDay.payment.by_hours', { cost: money(p.attendance_cost) }),
  ];
  return (
    <>
      <View style={s.card} testID="pay-record">
        <Text style={[s.amount, undone ? s.undone : null]}>{money(p.amount)}</Text>
        <View style={s.badge}>
          <PaidBadge p={p} />
        </View>
        {facts.map((fact) => (
          <Text key={fact} style={s.fact}>
            {fact}
          </Text>
        ))}
        <Recorded r={p} />
      </View>
      {undone ? <Note testID="pay-taken-back">{t('payDay.payment.taken_back')}</Note> : null}
      {p.changed ? (
        <Note warn testID="pay-changed">
          {t('payDay.payment.changed')}
        </Note>
      ) : null}
      <Section title={t('payDay.form.days')}>
        <RowCard>
          {p.covered.map((r, i) => (
            <WorkedDay key={i} r={r} dayHours={p.default_day_hours} />
          ))}
        </RowCard>
      </Section>
      {undone ? null : (
        <ChangeButton
          saver={saver}
          label={t('money.take_back')}
          ask={{
            title: t('payDay.payment.take_back_title', {
              name: p.worker.display_name,
              amount: money(p.amount),
            }),
            body: t('payDay.payment.take_back_body'),
          }}
          send={() => takeBackWorkerPayment(p.worker_payment_id)}
          done={back}
          buttonTestID="take-back"
        />
      )}
    </>
  );
}

const base = StyleSheet.create({
  card: {
    backgroundColor: tokens.surface,
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 18,
    padding: 14,
    gap: 3,
  },
  amount: {
    fontSize: 28,
    fontWeight: '800',
    color: tokens.ink,
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.5,
  },
  undone: { color: tokens.muted, textDecorationLine: 'line-through' },
  badge: { alignItems: 'flex-start' },
  fact: { fontSize: 14, color: tokens.ink2, fontVariant: ['tabular-nums'] },
});
