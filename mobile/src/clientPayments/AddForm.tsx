import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { createPayment } from '../api/clientPayments';
import { ActionButton } from '../money/ActionButton';
import { money, typedAmount } from '../money/amounts';
import { AmountField, Field, SaveButton } from '../money/fields';
import { Note } from '../money/Page';
import { useFormGuard } from '../money/useFormGuard';
import { newCaptureId } from '../siteLog/ids';
import { DueDateField } from '../tasks/DueDateField';
import { useOneShotBack } from '../util/navigation';
import { NameField, usableName } from './NameField';
import { useSavePayment } from './useSavePayment';

/**
 * One more payment on the Job's list. A contract has several, so the second
 * button keeps the page open for the next one.
 */
export function AddForm({ jobId, note }: { jobId: string; note: string | null }) {
  const { t } = useTranslation();
  const saver = useSavePayment();
  const back = useOneShotBack(`/jobs/${jobId}/payments` as never);
  // One key per payment: sent again, it adds nothing.
  const [key, setKey] = useState(newCaptureId);
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [day, setDay] = useState<string | null>(null);
  const [dayReadable, setDayReadable] = useState(true);
  const [added, setAdded] = useState<{ name: string; amount: string } | null>(null);
  useFormGuard(name.trim() !== '' || text.trim() !== '' || day !== null, saver.phase);

  const amount = typedAmount(text);
  const open = saver.phase === 'idle';
  const ready = usableName(name) && amount !== null && dayReadable;

  const submit = (done: () => void) => {
    if (amount === null) return;
    const body = { create_client_id: key, name: name.trim(), amount, expected_on: day };
    saver.save(() => createPayment(jobId, body), done);
  };
  const next = () => {
    setAdded({ name: name.trim(), amount: money(amount ?? 0) });
    setKey(newCaptureId());
    setName('');
    setText('');
    setDay(null);
    saver.reset();
  };

  return (
    <>
      {note ? <Note testID="payment-list-so-far">{note}</Note> : null}
      {added ? <Note testID="payment-added">{t('clientPayments.form.added', added)}</Note> : null}
      <NameField value={name} onChange={setName} disabled={!open} />
      <AmountField
        label={t('clientPayments.form.amount')}
        value={text}
        onChange={setText}
        disabled={!open}
        note={t('clientPayments.form.amount_note')}
        testID="payment-amount"
      />
      <Field label={t('clientPayments.form.expected_on')}>
        <DueDateField
          value={day}
          onChange={setDay}
          onValidityChange={setDayReadable}
          disabled={!open}
          noneLabel={t('clientPayments.line.no_day')}
        />
      </Field>
      <SaveButton
        saver={saver}
        label={t('common.save')}
        ready={ready}
        onSave={() => submit(back)}
      />
      <ActionButton
        wide
        label={t('clientPayments.form.save_and_next')}
        onPress={() => submit(next)}
        disabled={!open || !ready}
        testID="payment-save-next"
      />
    </>
  );
}
