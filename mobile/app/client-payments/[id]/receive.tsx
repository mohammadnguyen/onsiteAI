import { useTranslation } from 'react-i18next';

import { ReceiveForm } from '../../../src/clientPayments/ReceiveForm';
import { PaymentPage } from '../../../src/clientPayments/PaymentPage';

export default function ReceiveClientPaymentScreen() {
  const { t } = useTranslation();
  return (
    <PaymentPage title={t('clientPayments.action.receive')}>{(p) => <ReceiveForm p={p} />}</PaymentPage>
  );
}
