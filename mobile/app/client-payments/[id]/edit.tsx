import { useTranslation } from 'react-i18next';

import { EditForm } from '../../../src/clientPayments/EditForm';
import { PaymentPage } from '../../../src/clientPayments/PaymentPage';

export default function EditClientPaymentScreen() {
  const { t } = useTranslation();
  return (
    <PaymentPage title={t('clientPayments.action.edit')}>{(p) => <EditForm p={p} />}</PaymentPage>
  );
}
