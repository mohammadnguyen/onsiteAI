import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import type { ClientPayment } from '../api/clientPayments';
import { ActionButton } from '../money/ActionButton';

/** The pages below app/client-payments/[id]. */
export type Step = 'ask' | 'receive' | 'postpone' | 'edit';

/** Opens the page where something about a payment is recorded. The tap itself
 * records nothing. */
export function StepButton({
  p,
  step,
  label,
  solid,
  wide,
  disabled,
}: {
  p: ClientPayment;
  step: Step;
  /** Instead of the step's own name. */
  label?: string;
  solid?: boolean;
  wide?: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <ActionButton
      label={label ?? t(`clientPayments.action.${step}`)}
      // navigate, not push: a double tap must not open it twice.
      onPress={() => router.navigate(`/client-payments/${p.client_payment_id}/${step}` as never)}
      kind={solid ? 'solid' : undefined}
      wide={wide}
      disabled={disabled}
      testID={`payment-${step}:${p.client_payment_id}`}
    />
  );
}
