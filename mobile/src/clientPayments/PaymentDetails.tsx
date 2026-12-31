import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import {
  removePayment,
  takeBackAsk,
  takeBackReceipt,
  type ClientPayment,
  type ClientPaymentReceipt,
} from '../api/clientPayments';
import { ActionButton } from '../money/ActionButton';
import { centsOf, money } from '../money/amounts';
import { LinkRow } from '../money/LinkRow';
import { RowCard } from '../money/RowCard';
import { confirmDestructive } from '../siteLog/dialogs';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { formatDayShort } from '../util/dates';
import { useOneShotBack } from '../util/navigation';
import { useToday } from '../util/useToday';
import { forgetPayment } from './queries';
import { stageOf } from './rules';
import { StageBadge } from './StageBadge';
import { StepButton } from './StepButton';
import { useSavePayment } from './useSavePayment';
import { onItsJob } from './wording';

/** One payment: how it stands, what can be recorded next, and what was
 * recorded, where a mistake is taken back. */
export function PaymentDetails({ p }: { p: ClientPayment }) {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  const qc = useQueryClient();
  const today = useToday();
  const back = useOneShotBack('/client-payments' as never);
  const saver = useSavePayment();
  const [sentFor, setSentFor] = useState(p.version);

  const id = p.client_payment_id;
  const stage = stageOf(p, today);
  const isOpen = stage !== 'received';
  const sending = saver.phase === 'sending';
  const day = (iso: string) => formatDayShort(iso, today);
  // No answer came back, but what was read since shows how it went.
  const settled = saver.phase === 'unsure' && p.version !== sentFor;

  const confirm = (
    question: { title: string; body: string; confirmLabel: string },
    send: () => Promise<ClientPayment | void>,
    done: () => void = saver.reset,
  ) =>
    confirmDestructive({
      ...question,
      cancelLabel: t('common.cancel'),
      onConfirm: () => {
        setSentFor(p.version);
        saver.save(send, done);
      },
    });

  const undoAsk = () =>
    confirm(
      {
        title: t('clientPayments.undo.ask_title'),
        body: t('clientPayments.undo.ask_body'),
        confirmLabel: t('clientPayments.action.take_back'),
      },
      () => takeBackAsk(id, p.version),
    );
  const undoReceipt = (r: ClientPaymentReceipt) =>
    confirm(
      {
        title: t('clientPayments.undo.receipt_title', {
          amount: money(r.amount),
          day: day(r.received_on),
        }),
        body: t('clientPayments.undo.receipt_body'),
        confirmLabel: t('clientPayments.action.take_back'),
      },
      () => takeBackReceipt(id, r.receipt_id, p.version),
    );
  const remove = () =>
    confirm(
      {
        title: t('clientPayments.undo.remove_title', { name: p.name }),
        body: t('clientPayments.undo.remove_body'),
        confirmLabel: t('clientPayments.action.remove'),
      },
      () => removePayment(id, p.version),
      () => {
        back();
        forgetPayment(qc, p);
      },
    );

  return (
    <>
      <View style={s.card}>
        <Text
          style={s.amount}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.7}
          testID="payment-amount"
        >
          {money(p.amount)}
        </Text>
        <View style={s.badge}>
          <StageBadge p={p} today={today} />
        </View>
        {onItsJob(p, today, t).map((line) => (
          <Text key={line} style={s.line}>
            {line}
          </Text>
        ))}
      </View>
      {saver.problem && !settled ? (
        <Text style={s.problem} testID="payment-problem">
          {saver.problem}
        </Text>
      ) : null}
      {saver.phase === 'unsure' && !settled ? (
        <ActionButton
          label={t('money.send_again')}
          onPress={saver.again}
          wide
          testID="payment-again"
        />
      ) : null}
      {isOpen && p.asked_on === null ? (
        <>
          <StepButton p={p} step="ask" solid wide disabled={sending} />
          {stage === 'question' ? <StepButton p={p} step="postpone" wide disabled={sending} /> : null}
          <StepButton p={p} step="receive" wide disabled={sending} />
        </>
      ) : null}
      {isOpen && p.asked_on !== null ? (
        <StepButton p={p} step="receive" solid wide disabled={sending} />
      ) : null}
      <LinkRow
        label={t('clientPayments.on_job', { job: p.job.job_name })}
        href={`/jobs/${p.job.job_id}/payments`}
        testID="payment-job"
      />

      {p.asked_on !== null || p.receipts.length > 0 ? (
        <>
          <Text style={s.title}>{t('clientPayments.records')}</Text>
          <RowCard>
            {p.asked_on !== null ? (
              <View style={s.record} testID="record-ask">
                <Text style={s.recordText}>
                  {t('clientPayments.line.asked', {
                    asked: day(p.asked_on),
                    due: p.due_on === null ? '' : day(p.due_on),
                  })}
                </Text>
                {isOpen ? (
                  <View style={s.buttons}>
                    <StepButton
                      p={p}
                      step="ask"
                      label={t('clientPayments.action.change')}
                      disabled={sending}
                    />
                    <ActionButton
                      label={t('clientPayments.action.take_back')}
                      onPress={undoAsk}
                      kind="danger"
                      disabled={sending}
                      testID="undo-ask"
                    />
                  </View>
                ) : null}
              </View>
            ) : null}
            {p.receipts.map((r) => (
              <Receipt
                key={r.receipt_id}
                r={r}
                day={day(r.received_on)}
                onUndo={() => undoReceipt(r)}
                disabled={sending}
              />
            ))}
          </RowCard>
        </>
      ) : null}

      <StepButton p={p} step="edit" wide disabled={sending} />
      {centsOf(p.received) === 0 ? (
        <ActionButton
          label={t('clientPayments.action.remove')}
          onPress={remove}
          kind="danger"
          wide
          disabled={sending}
          testID="payment-remove"
        />
      ) : null}
    </>
  );
}

function Receipt({
  r,
  day,
  onUndo,
  disabled,
}: {
  r: ClientPaymentReceipt;
  day: string;
  onUndo: () => void;
  disabled: boolean;
}) {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  const when = (at: string) => new Date(at).toLocaleString();
  const undone = r.taken_back_at !== null;
  return (
    <View style={s.record} testID={`receipt:${r.receipt_id}`}>
      <Text style={[s.recordText, undone ? s.undone : null]}>
        {t('clientPayments.receipt.line', { amount: money(r.amount), day })}
      </Text>
      <Text style={s.by}>
        {t('clientPayments.receipt.by', {
          name: r.recorded_by?.full_name ?? '—',
          when: when(r.created_at),
        })}
      </Text>
      {r.taken_back_at !== null ? (
        <Text style={s.by}>
          {t('clientPayments.receipt.taken_back', {
            name: r.taken_back_by?.full_name ?? '—',
            when: when(r.taken_back_at),
          })}
        </Text>
      ) : (
        <View style={s.buttons}>
          <ActionButton
            label={t('clientPayments.action.take_back')}
            onPress={onUndo}
            kind="danger"
            disabled={disabled}
            testID={`undo-receipt:${r.receipt_id}`}
          />
        </View>
      )}
    </View>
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
  badge: { alignItems: 'flex-start' },
  amount: {
    fontSize: 28,
    fontWeight: '800',
    color: tokens.ink,
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.5,
  },
  line: { fontSize: 14, color: tokens.ink2, fontVariant: ['tabular-nums'] },
  problem: { fontSize: 13, color: tokens.bad },
  title: { marginTop: 4, fontSize: 13, fontWeight: '700', color: tokens.ink2 },
  record: { paddingVertical: 12, gap: 4 },
  recordText: {
    fontSize: 14.5,
    fontWeight: '600',
    color: tokens.ink,
    fontVariant: ['tabular-nums'],
  },
  undone: { color: tokens.muted, textDecorationLine: 'line-through' },
  by: { fontSize: 12.5, color: tokens.ink3 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
});
