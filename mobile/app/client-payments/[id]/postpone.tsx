import { useTranslation } from 'react-i18next';

import { PostponeForm } from '../../../src/clientPayments/PostponeForm';
import { PaymentPage } from '../../../src/clientPayments/PaymentPage';

export default function PostponeClientPaymentScreen() {
  const { t } = useTranslation();
  return (
    <PaymentPage title={t('clientPayments.action.postpone')}>{(p) => <PostponeForm p={p} />}</PaymentPage>
  );
}
