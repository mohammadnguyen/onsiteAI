import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { ClientPayment, OpenClientPayments } from '../api/clientPayments';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { useToday } from '../util/useToday';
import { money } from './amounts';
import { LinkRow } from './LinkRow';
import { Note } from './Page';
import { PaymentRow, RowCard } from './PaymentRow';
import { withSums } from './queries';
import { byStage, type Stage } from './rules';
import { StepButton } from './StepButton';
import { amongAll } from './wording';

/** What to look at first comes first. */
const GROUPS = ['overdue', 'question', 'waiting', 'later', 'no_day'] as const satisfies readonly Stage[];

/** Every payment not yet received in full, over all Jobs, finished ones too. */
export function OpenPayments({ open }: { open: OpenClientPayments }) {
  const { t } = useTranslation();
  const groups = byStage(open.payments, useToday());
  const without = open.jobs_without_payments;
  if (open.payments.length === 0 && without.length === 0) {
    return <Note testID="open-none">{t('clientPayments.none_open')}</Note>;
  }
  return (
    <>
      {GROUPS.map((group) =>
        groups[group].length > 0 ? (
          <Group key={group} group={group} payments={groups[group]} />
        ) : null,
      )}
      {without.length > 0 ? (
        <Section title={t('clientPayments.group.no_plan')}>
          {without.map((job) => (
            <LinkRow
              key={job.job_id}
              label={job.job_name}
              href={`/jobs/${job.job_id}/payments`}
              testID={`no-plan:${job.job_id}`}
            />
          ))}
        </Section>
      ) : null}
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const s = useScaledStyles(base);
  return (
    <View style={s.section}>
      <Text style={s.title}>{title}</Text>
      {children}
    </View>
  );
}

function Group({
  group,
  payments,
}: {
  group: (typeof GROUPS)[number];
  payments: ClientPayment[];
}) {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  const today = useToday();
  // Nothing to do about these yet: their number and sum are enough.
  const folds = group === 'later';
  const [unfolded, setUnfolded] = useState(false);
  return (
    <Section title={t(`clientPayments.group.${group}`)}>
      {group === 'overdue' ? <Note>{t('clientPayments.check_bank')}</Note> : null}
      {folds ? (
        <Pressable
          style={({ pressed }) => [s.fold, pressed ? s.pressed : null]}
          onPress={() => setUnfolded((shown) => !shown)}
          accessibilityRole="button"
          accessibilityState={{ expanded: unfolded }}
          testID="open-later"
        >
          <Text style={s.foldText}>
            {t('clientPayments.later_sum', {
              count: payments.length,
              sum: money(withSums(payments).not_asked),
            })}
          </Text>
          <Text style={s.foldLink}>
            {t(`clientPayments.${unfolded ? 'fold' : 'unfold'}`)}
          </Text>
        </Pressable>
      ) : null}
      {!folds || unfolded ? (
        <RowCard>
          {payments.map((p) => (
            <PaymentRow
              key={p.client_payment_id}
              p={p}
              title={`${p.job.job_name} · ${p.name}`}
              details={amongAll(p, today, t)}
              amount={p.outstanding}
            >
              {group === 'question' ? <StepButton p={p} step="postpone" /> : null}
              {group === 'question' ? <StepButton p={p} step="ask" /> : null}
            </PaymentRow>
          ))}
        </RowCard>
      ) : null}
    </Section>
  );
}

const base = StyleSheet.create({
  section: { gap: 8 },
  title: { marginTop: 4, fontSize: 13, fontWeight: '700', color: tokens.ink2 },
  fold: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: tokens.surface,
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  pressed: { opacity: 0.8 },
  foldText: { flex: 1, fontSize: 14.5, color: tokens.ink, fontVariant: ['tabular-nums'] },
  foldLink: { fontSize: 14, fontWeight: '600', color: tokens.primary },
});
