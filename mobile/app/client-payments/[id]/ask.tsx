import { useTranslation } from 'react-i18next';

import { AskForm } from '../../../src/clientPayments/AskForm';
import { PaymentPage } from '../../../src/clientPayments/PaymentPage';

export default function AskForClientPaymentScreen() {
  const { t } = useTranslation();
  return (
    <PaymentPage title={t('clientPayments.action.ask')}>{(p) => <AskForm p={p} />}</PaymentPage>
  );
}
