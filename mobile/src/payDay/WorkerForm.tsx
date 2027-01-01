import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import {
  leaveWorkerOut,
  recordWorkersPaid,
  type PayDayLine,
  type PayList,
} from '../api/payDay';
import { DatePills } from '../components/DatePills';
import { amountText, money, typedAmount } from '../money/amounts';
import { ChangeButton } from '../money/ChangeButton';
import { AmountField, Field, Problem, SaveButton } from '../money/fields';
import { Note } from '../money/Page';
import { RowCard } from '../money/RowCard';
import { Section } from '../money/Section';
import { useFormGuard } from '../money/useFormGuard';
import { useSeen } from '../money/useSeen';
import { newCaptureId } from '../siteLog/ids';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { formatDayShort } from '../util/dates';
import { useOneShotBack } from '../util/navigation';
import { useToday } from '../util/useToday';
import { useSavePayDay } from './queries';
import { hasAmount } from './rules';
import { WhichPayDay } from './WhichPayDay';
import { madeOf, paidBefore, whoIs } from './wording';
import { WorkedDay } from './WorkedDay';

/**
 * One worker was paid. The amount starts as what the attendance comes to and
 * the day as today, so the button names both: it is the builder who says what
 * was paid, not the app.
 *
 * The form is about the pay day it was opened for. When another one is up by
 * then it ends, instead of turning into the form for that one.
 */
export function WorkerForm({
  list,
  line,
  listed,
}: {
  /** Of the pay day the form was opened for, as it was read last. */
  list: PayList;
  line: PayDayLine;
  /** False: it is how the line was last, and the worker is off that list. */
  listed: boolean;
}) {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  const today = useToday();
  const back = useOneShotBack('/pay-day' as never);
  const saver = useSavePayDay();
  const leaving = useSavePayDay();
  const seen = useSeen(line.seen, saver);
  // One key for this form: sent again, it records nothing twice.
  const [key] = useState(newCaptureId);
  const [typed, setTyped] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [dayReadable, setDayReadable] = useState(true);
  // What is on its way stays in the fields, whatever is read in the meantime.
  // After a no they show again what the attendance comes to now.
  const [sent, setSent] = useState<{ text: string; day: string } | null>(null);
  const { worker, cost } = line;
  const open = saver.phase === 'idle';
  const fields =
    !open && sent !== null
      ? sent
      : {
          text: typed ?? (hasAmount(line) ? amountText(line.cost) : ''),
          day: picked ?? today,
        };
  const amount = typedAmount(fields.text);
  const toCome = fields.day > today;
  const waiting = saver.phase !== 'idle' || ['sending', 'saved'].includes(leaving.phase);
  const isGone = !listed && !waiting;
  useFormGuard(
    (typed !== null || picked !== null) && leaving.phase !== 'saved' && !isGone,
    saver.phase,
  );
  if (isGone) {
    return (
      <>
        <Problem saver={saver} />
        <Note testID="pay-gone">{t('payDay.form.gone')}</Note>
      </>
    );
  }
  const once = paidBefore(line, today, t);

  const submit = () => {
    if (amount === null) return;
    setSent(fields);
    saver.save(
      () =>
        recordWorkersPaid({
          pay_day: list.pay_day,
          paid_on: fields.day,
          items: [{ create_client_id: key, worker_id: worker.worker_id, seen, amount }],
        }),
      back,
    );
  };

  return (
    <>
      <WhichPayDay list={list} />
      <View testID="pay-worker">
        {[...whoIs(worker, t), ...madeOf(line, list.default_day_hours, today, t)].map((fact) => (
          <Text key={fact} style={s.fact}>
            {fact}
          </Text>
        ))}
      </View>
      {once === null ? null : (
        <>
          <Note warn testID="pay-paid-before">
            {once}
          </Note>
          <Note testID="pay-same-work">{t('payDay.form.same_work')}</Note>
        </>
      )}
      <AmountField
        label={t('payDay.form.amount')}
        value={fields.text}
        onChange={setTyped}
        disabled={!open}
        note={
          cost === null
            ? t('payDay.form.no_rate')
            : t('payDay.form.by_hours', { cost: money(cost) })
        }
        testID="payment-amount"
      />
      <Field label={t('payDay.form.paid_on')} problem={toCome ? t('money.to_come') : null}>
        <DatePills
          value={fields.day}
          onChange={setPicked}
          onValidityChange={setDayReadable}
          disabled={!open}
          bare
        />
      </Field>
      <SaveButton
        saver={saver}
        label={
          amount === null
            ? t('common.save')
            : t('payDay.form.record', {
                name: worker.display_name,
                amount: money(amount),
                day: formatDayShort(fields.day, today),
              })
        }
        ready={amount !== null && !toCome && dayReadable && leaving.phase === 'idle'}
        onSave={submit}
      />
      <Section title={t('payDay.form.days')}>
        <RowCard>
          {line.records.map((r, i) => (
            <WorkedDay key={i} r={r} dayHours={list.default_day_hours} />
          ))}
        </RowCard>
      </Section>
      <ChangeButton
        saver={leaving}
        label={t('payDay.action.leave_out')}
        ask={{
          title: t('payDay.leave_out.title', { name: worker.display_name }),
          body: t('payDay.leave_out.body'),
        }}
        send={() => leaveWorkerOut(worker.worker_id)}
        done={back}
        disabled={!open}
        buttonTestID="leave-out"
      />
    </>
  );
}

const base = StyleSheet.create({
  fact: {
    fontSize: 14,
    color: tokens.ink2,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
});
