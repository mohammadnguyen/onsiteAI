import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { recordReceipt, type ClientPayment } from '../api/clientPayments';
import { DatePills } from '../components/DatePills';
import { confirmDestructive } from '../siteLog/dialogs';
import { newCaptureId } from '../siteLog/ids';
import { formatDayShort } from '../util/dates';
import { useOneShotBack } from '../util/navigation';
import { useToday } from '../util/useToday';
import { amountText, centsOf, money, typedAmount } from './amounts';
import { AmountField, Field, SaveButton } from './fields';
import { Note } from './Page';
import { useJobPayments } from './queries';
import { looksRecorded } from './rules';
import { useFormGuard } from './useFormGuard';
import { useSavePayment } from './useSavePayment';

/**
 * Money that arrived for this payment, all of it or a part. The amount and
 * the day are filled in beforehand, so the button names both: it is the
 * builder who says what reached the account, not the app.
 */
export function ReceiveForm({ p }: { p: ClientPayment }) {
  const { t } = useTranslation();
  const today = useToday();
  const saver = useSavePayment();
  const back = useOneShotBack('/client-payments' as never);
  const onJob = useJobPayments(p.job.job_id);
  // One key for this form: sent again, it records nothing twice.
  const [key] = useState(newCaptureId);
  const [typed, setTyped] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [dayReadable, setDayReadable] = useState(true);
  useFormGuard(typed !== null || picked !== null, saver.phase);

  const text = typed ?? amountText(p.outstanding);
  const amount = typedAmount(text);
  const day = picked ?? today;
  const open = saver.phase === 'idle';
  const tooMuch = open && amount !== null && centsOf(amount) > centsOf(p.outstanding);
  const toCome = day > today;

  if (open && centsOf(p.outstanding) <= 0) {
    return <Note testID="received-in-full">{t('clientPayments.refused.received_in_full')}</Note>;
  }

  const submit = () => {
    if (amount === null) return;
    const send = () => {
      // What is sent stays in the fields, whatever is read in the meantime.
      setTyped(text);
      setPicked(day);
      saver.save(
        () =>
          recordReceipt(p.client_payment_id, {
            expected_version: p.version,
            create_client_id: key,
            amount,
            received_on: day,
          }),
        back,
      );
    };
    const before = looksRecorded(onJob.data?.payments ?? [p], amount, day);
    if (before === null) {
      send();
      return;
    }
    confirmDestructive({
      title: t('clientPayments.twice.title'),
      body: t('clientPayments.twice.body', {
        name: before.payment.name,
        amount: money(before.receipt.amount),
        day: formatDayShort(before.receipt.received_on, today),
      }),
      confirmLabel: t('clientPayments.twice.confirm'),
      cancelLabel: t('common.cancel'),
      onConfirm: send,
    });
  };

  return (
    <>
      <AmountField
        label={t('clientPayments.form.received_amount')}
        value={text}
        onChange={setTyped}
        disabled={!open}
        note={t('clientPayments.form.received_note')}
        problem={
          tooMuch ? t('clientPayments.form.too_much', { open: money(p.outstanding) }) : null
        }
        testID="payment-amount"
      />
      <Field
        label={t('clientPayments.form.received_on')}
        problem={toCome ? t('clientPayments.form.to_come') : null}
      >
        <DatePills
          value={day}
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
            : t('clientPayments.form.record_receipt', {
                amount: money(amount),
                day: formatDayShort(day, today),
              })
        }
        // The Job's list is what tells whether this money is already on it.
        ready={amount !== null && !tooMuch && !toCome && dayReadable && !onJob.isPending}
        onSave={submit}
      />
    </>
  );
}
