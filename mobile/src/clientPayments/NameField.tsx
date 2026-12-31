import { useTranslation } from 'react-i18next';

import { PAYMENT_NAME_MAX } from '../api/clientPayments';
import { TextField } from '../money/fields';

/** Counted like the server counts: a character, not half of an emoji. */
const lengthOf = (name: string) => Array.from(name.trim()).length;

export function usableName(name: string): boolean {
  return lengthOf(name) > 0 && lengthOf(name) <= PAYMENT_NAME_MAX;
}

/** What the contract calls the payment. */
export function NameField({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (name: string) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const tooLong = lengthOf(value) > PAYMENT_NAME_MAX;
  return (
    <TextField
      label={t('clientPayments.form.name')}
      value={value}
      onChange={onChange}
      disabled={disabled}
      placeholder={t('clientPayments.form.name_example')}
      problem={tooLong ? t('clientPayments.form.name_too_long', { max: PAYMENT_NAME_MAX }) : null}
      testID="payment-name"
    />
  );
}
