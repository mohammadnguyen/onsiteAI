import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { askForPayment, type ClientPayment } from '../api/clientPayments';
import { DatePills } from '../components/DatePills';
import { amountText, centsOf, money, typedAmount } from '../money/amounts';
import { AmountField, Field, SaveButton } from '../money/fields';
import { useFormGuard } from '../money/useFormGuard';
import { DueDateField } from '../tasks/DueDateField';
import { addDaysISO, formatDayShort } from '../util/dates';
import { useOneShotBack } from '../util/navigation';
import { useToday } from '../util/useToday';
import { useJobPayments } from './queries';
import { usualTerm } from './rules';
import { useSavePayment } from './useSavePayment';
import { useSeenVersion } from './useSeenVersion';

/**
 * The builder asked the client for this payment, outside Forey: how much, on
 * which day, and when it is due. It also corrects what was recorded before.
 */
export function AskForm({ p }: { p: ClientPayment }) {
  const { t } = useTranslation();
  const today = useToday();
  const saver = useSavePayment();
  const seen = useSeenVersion(p, saver);
  const back = useOneShotBack('/client-payments' as never);
  const onJob = useJobPayments(p.job.job_id);
  // Null until touched. Until then a field shows what is known now.
  const [typed, setTyped] = useState<string | null>(null);
  const [pickedAsked, setAsked] = useState<string | null>(null);
  const [pickedDue, setDue] = useState<string | null>(null);
  const [askedReadable, setAskedReadable] = useState(true);
  const [dueReadable, setDueReadable] = useState(true);
  useFormGuard(typed !== null || pickedAsked !== null || pickedDue !== null, saver.phase);

  const text = typed ?? amountText(p.amount);
  const amount = typedAmount(text);
  const askedOn = pickedAsked ?? p.asked_on ?? today;
  const usual = addDaysISO(askedOn, usualTerm(onJob.data?.payments ?? []));
  const dueOn = pickedDue ?? p.due_on ?? usual;

  const open = saver.phase === 'idle';
  const some = centsOf(p.received) > 0 ? { received: money(p.received) } : null;
  const tooLittle = open && some && amount !== null && centsOf(amount) <= centsOf(p.received);
  const toCome = askedOn > today;
  const backwards = dueOn < askedOn;

  const submit = () => {
    if (amount === null) return;
    // What is sent stays in the fields, whatever is read in the meantime.
    setTyped(text);
    setAsked(askedOn);
    setDue(dueOn);
    saver.save(
      () =>
        askForPayment(p.client_payment_id, {
          expected_version: seen,
          amount,
          asked_on: askedOn,
          due_on: dueOn,
        }),
      back,
    );
  };

  return (
    <>
      <AmountField
        label={t('clientPayments.form.asked_amount')}
        value={text}
        onChange={setTyped}
        disabled={!open}
        note={some ? t('clientPayments.form.whole_amount', some) : null}
        problem={tooLittle ? t('clientPayments.form.not_above_received', some) : null}
        testID="payment-amount"
      />
      <Field
        label={t('clientPayments.form.asked_on')}
        problem={toCome ? t('clientPayments.form.to_come') : null}
      >
        <DatePills
          value={askedOn}
          onChange={setAsked}
          onValidityChange={setAskedReadable}
          disabled={!open}
          bare
        />
      </Field>
      <Field
        label={t('clientPayments.form.due_on')}
        problem={backwards ? t('clientPayments.form.due_first') : null}
      >
        <DueDateField
          value={dueOn}
          onChange={setDue}
          onValidityChange={setDueReadable}
          disabled={!open}
          clearable={false}
        />
      </Field>
      <SaveButton
        saver={saver}
        label={
          amount === null
            ? t('common.save')
            : t('clientPayments.form.record_ask', {
                amount: money(amount),
                day: formatDayShort(askedOn, today),
              })
        }
        ready={
          amount !== null &&
          !tooLittle &&
          !toCome &&
          !backwards &&
          askedReadable &&
          dueReadable
        }
        onSave={submit}
      />
    </>
  );
}
