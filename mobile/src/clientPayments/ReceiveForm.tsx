import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { recordReceipt, type ClientPayment } from '../api/clientPayments';
import { DatePills } from '../components/DatePills';
import { amountText, centsOf, money, typedAmount } from '../money/amounts';
import { AmountField, Field, SaveButton } from '../money/fields';
import { Note } from '../money/Page';
import { refusalOf } from '../money/refusals';
import { useFormGuard } from '../money/useFormGuard';
import { confirmDestructive } from '../siteLog/dialogs';
import { newCaptureId } from '../siteLog/ids';
import { formatDayShort } from '../util/dates';
import { useOneShotBack } from '../util/navigation';
import { useToday } from '../util/useToday';
import { CLIENT_PAYMENTS } from './area';
import { useJobPayments } from './queries';
import { looksRecorded } from './rules';
import { useSavePayment } from './useSavePayment';
import { useSeenVersion } from './useSeenVersion';

/**
 * Money that arrived for this payment, all of it or a part. The amount and
 * the day are filled in beforehand, so the button names both: it is the
 * builder who says what reached the account, not the app.
 */
export function ReceiveForm({ p }: { p: ClientPayment }) {
  const { t } = useTranslation();
  const today = useToday();
  const saver = useSavePayment();
  const seen = useSeenVersion(p, saver);
  const back = useOneShotBack('/client-payments' as never);
  const onJob = useJobPayments(p.job.job_id);
  // One key for this form: sent again, it records nothing twice.
  const [key] = useState(newCaptureId);
  const [typed, setTyped] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [dayReadable, setDayReadable] = useState(true);
  // The amount of which the server said that the Job has it already.
  const [known, setKnown] = useState<string | null>(null);
  const inFull = centsOf(p.outstanding) <= 0;
  useFormGuard(!inFull && (typed !== null || picked !== null), saver.phase);

  const text = typed ?? amountText(p.outstanding);
  const amount = typedAmount(text);
  const day = picked ?? today;
  const open = saver.phase === 'idle';
  const tooMuch = open && amount !== null && centsOf(amount) > centsOf(p.outstanding);
  const toCome = day > today;

  if (open && inFull) {
    return <Note testID="received-in-full">{t('clientPayments.refused.received_in_full')}</Note>;
  }

  const submit = () => {
    if (amount === null) return;
    const send = (otherMoney: boolean) => {
      // What is sent stays in the fields, whatever is read in the meantime.
      setTyped(text);
      setPicked(day);
      saver.save(
        () =>
          recordReceipt(p.client_payment_id, {
            expected_version: seen,
            create_client_id: key,
            amount,
            received_on: day,
            ...(otherMoney ? { other_money: true } : null),
          }).catch((error: unknown) => {
            if (refusalOf(CLIENT_PAYMENTS, error) === 'looks_recorded') setKnown(amount);
            throw error;
          }),
        back,
      );
    };
    // Asked about at once when this phone has read it. The server looks at the
    // whole Job, and refuses unless they said that it is other money.
    const others = (onJob.data?.payments ?? []).filter(
      (x) => x.client_payment_id !== p.client_payment_id,
    );
    const before = looksRecorded([p, ...others], amount, day);
    if (before === null && known !== amount) {
      send(false);
      return;
    }
    confirmDestructive({
      title: t('clientPayments.twice.title'),
      body: before
        ? t('clientPayments.twice.body', {
            name: before.payment.name,
            amount: money(before.receipt.amount),
            day: formatDayShort(before.receipt.received_on, today),
          })
        : t('clientPayments.twice.body_unseen', { amount: money(amount) }),
      confirmLabel: t('clientPayments.twice.confirm'),
      cancelLabel: t('common.cancel'),
      onConfirm: () => send(true),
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
        ready={amount !== null && !tooMuch && !toCome && dayReadable}
        onSave={submit}
      />
    </>
  );
}
