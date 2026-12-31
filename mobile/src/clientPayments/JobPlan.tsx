import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import type { JobClientPayments } from '../api/clientPayments';
import type { JobWithDetailPublic } from '../api/hooks/useJobs';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { useToday } from '../util/useToday';
import { ActionButton } from './ActionButton';
import { centsOf, contractPrice, money, sameMoney } from './amounts';
import { Figures } from './Figures';
import { LinkRow } from './LinkRow';
import { Note } from './Page';
import { PaymentRow, RowCard } from './PaymentRow';
import { stageOf } from './rules';
import { StageBadge } from './StageBadge';
import { StepButton } from './StepButton';
import { onItsJob } from './wording';

/**
 * A Job's payments in the order they were typed in, below how far they are.
 * What the contract says stands next to what the list adds up to; the app
 * gives no verdict on the two.
 */
export function JobPlan({
  jobId,
  job,
  plan,
}: {
  jobId: string;
  job: JobWithDetailPublic | undefined;
  plan: JobClientPayments;
}) {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  const today = useToday();
  const { payments } = plan;
  const some = payments.length > 0;
  const price = contractPrice(job);
  const sum = money(plan.planned);

  const open = payments.filter((p) => centsOf(p.outstanding) > 0);
  // The one solid button: for the money that was asked for first.
  const firstAsked = open.find((p) => p.asked_on !== null);
  const firstNotAsked = open.find((p) => p.asked_on === null);

  return (
    <>
      {price || some ? (
        <View style={s.card}>
          <Text style={s.label}>
            {price === null
              ? t('clientPayments.plan.sum_label')
              : t(`clientPayments.plan.${price.withGst ? 'contract_with_gst' : 'contract'}`)}
          </Text>
          <Text
            style={s.amount}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
            testID="plan-amount"
          >
            {price ? money(price.amount) : sum}
          </Text>
          {price && some ? (
            <Text style={s.sum} testID="plan-sum">
              {sameMoney(price.amount, plan.planned)
                ? t('clientPayments.plan.sum_same', { sum })
                : t('clientPayments.plan.sum', { sum })}
            </Text>
          ) : null}
          {some ? (
            <View style={s.figures}>
              <Figures plan={plan} />
            </View>
          ) : null}
        </View>
      ) : null}
      {some ? (
        <RowCard>
          {payments.map((p) => {
            const stage = stageOf(p, today);
            return (
              <PaymentRow
                key={p.client_payment_id}
                p={p}
                title={p.name}
                details={onItsJob(p, today, t)}
                amount={p.amount}
                badge={<StageBadge p={p} today={today} />}
              >
                {stage === 'overdue' || stage === 'waiting' ? (
                  <StepButton p={p} step="receive" solid={p === firstAsked} />
                ) : null}
                {stage === 'question' ? <StepButton p={p} step="postpone" /> : null}
                {stage === 'question' || p === firstNotAsked ? (
                  <StepButton p={p} step="ask" />
                ) : null}
              </PaymentRow>
            );
          })}
        </RowCard>
      ) : (
        <Note testID="plan-empty">{t('clientPayments.plan.empty')}</Note>
      )}
      <ActionButton
        label={t('clientPayments.plan.add')}
        onPress={() => router.navigate(`/client-payments/new?jobId=${jobId}` as never)}
        kind={some ? undefined : 'solid'}
        wide
        testID="plan-add"
      />
      <LinkRow
        label={t('clientPayments.plan.all_jobs')}
        href="/client-payments"
        testID="plan-all-jobs"
      />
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
  },
  label: { fontSize: 12.5, color: tokens.ink2 },
  amount: {
    marginTop: 2,
    fontSize: 32,
    fontWeight: '800',
    color: tokens.ink,
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.8,
  },
  sum: { marginTop: 2, fontSize: 12.5, color: tokens.ink2, fontVariant: ['tabular-nums'] },
  figures: { marginTop: 12 },
});
