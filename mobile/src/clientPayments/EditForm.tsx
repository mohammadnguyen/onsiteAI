import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { editPayment, type ClientPayment } from '../api/clientPayments';
import { amountText, centsOf, money, typedAmount } from '../money/amounts';
import { AmountField, Field, SaveButton } from '../money/fields';
import { useFormGuard } from '../money/useFormGuard';
import { DueDateField } from '../tasks/DueDateField';
import { formatDayShort } from '../util/dates';
import { useOneShotBack } from '../util/navigation';
import { useToday } from '../util/useToday';
import { NameField, usableName } from './NameField';
import { useSavePayment } from './useSavePayment';
import { useSeenVersion } from './useSeenVersion';

/** Its name, its amount and, until it has been asked for, its expected day. */
export function EditForm({ p }: { p: ClientPayment }) {
  const { t } = useTranslation();
  const today = useToday();
  const saver = useSavePayment();
  const seen = useSeenVersion(p, saver);
  const back = useOneShotBack('/client-payments' as never);
  // Undefined until touched; a day can also be cleared, which is null.
  const [typedName, setName] = useState<string>();
  const [typed, setTyped] = useState<string>();
  const [picked, setPicked] = useState<string | null>();
  const [dayReadable, setDayReadable] = useState(true);

  const name = typedName ?? p.name;
  const text = typed ?? amountText(p.amount);
  const amount = typedAmount(text);
  const day = picked === undefined ? p.expected_on : picked;
  const otherAmount = amount !== null && centsOf(amount) !== centsOf(p.amount);
  // Only what is different is sent.
  const changes = {
    ...(name.trim() !== p.name ? { name: name.trim() } : null),
    ...(otherAmount ? { amount } : null),
    ...(day !== p.expected_on ? { expected_on: day } : null),
  };
  const changed = Object.keys(changes).length > 0;
  useFormGuard(changed || amount === null, saver.phase);

  const open = saver.phase === 'idle';
  const tooLittle = open && amount !== null && centsOf(amount) < centsOf(p.received);

  return (
    <>
      <NameField value={name} onChange={setName} disabled={!open} />
      <AmountField
        label={t('clientPayments.form.amount')}
        value={text}
        onChange={setTyped}
        disabled={!open}
        note={
          otherAmount && p.asked_on !== null
            ? t('clientPayments.form.amount_asked_note', {
                day: formatDayShort(p.asked_on, today),
              })
            : t('clientPayments.form.amount_note')
        }
        problem={
          tooLittle
            ? t('clientPayments.form.below_received', { received: money(p.received) })
            : null
        }
        testID="payment-amount"
      />
      {p.asked_on === null ? (
        <Field label={t('clientPayments.form.expected_on')}>
          <DueDateField
            value={day}
            onChange={setPicked}
            onValidityChange={setDayReadable}
            disabled={!open}
            noneLabel={t('clientPayments.line.no_day')}
          />
        </Field>
      ) : null}
      <SaveButton
        saver={saver}
        label={t('common.save')}
        ready={changed && usableName(name) && amount !== null && !tooLittle && dayReadable}
        onSave={() =>
          saver.save(
            () =>
              editPayment(p.client_payment_id, { expected_version: seen, ...changes }),
            back,
          )
        }
      />
    </>
  );
}
