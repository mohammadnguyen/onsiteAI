import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { editPayment, type ClientPayment } from '../api/clientPayments';
import { Field, SaveButton } from '../money/fields';
import { useFormGuard } from '../money/useFormGuard';
import { DueDateField } from '../tasks/DueDateField';
import { addDaysISO, formatDayShort } from '../util/dates';
import { useOneShotBack } from '../util/navigation';
import { useToday } from '../util/useToday';
import { useSavePayment } from './useSavePayment';
import { useSeenVersion } from './useSeenVersion';

const A_WEEK = 7;

/** The expected day has come, but the payment cannot be asked for yet. The
 * day moves, and the question comes back then. */
export function PostponeForm({ p }: { p: ClientPayment }) {
  const { t } = useTranslation();
  const today = useToday();
  const saver = useSavePayment();
  const seen = useSeenVersion(p, saver);
  const back = useOneShotBack('/client-payments' as never);
  const [picked, setPicked] = useState<string | null>(null);
  const [dayReadable, setDayReadable] = useState(true);
  useFormGuard(picked !== null, saver.phase);

  const day = picked ?? addDaysISO(today, A_WEEK);
  const open = saver.phase === 'idle';
  const tooSoon = open && day <= today;

  const submit = () => {
    setPicked(day);
    const change = { expected_version: seen, expected_on: day };
    saver.save(() => editPayment(p.client_payment_id, change), back);
  };

  return (
    <>
      <Field
        label={t('clientPayments.form.postpone_to')}
        problem={tooSoon ? t('clientPayments.form.after_today') : null}
      >
        <DueDateField
          value={day}
          onChange={setPicked}
          onValidityChange={setDayReadable}
          disabled={!open}
          clearable={false}
        />
      </Field>
      <SaveButton
        saver={saver}
        label={t('clientPayments.form.record_postpone', { day: formatDayShort(day, today) })}
        ready={!tooSoon && dayReadable}
        onSave={submit}
      />
    </>
  );
}
