import { useTranslation } from 'react-i18next';

import { Note, Page, Read } from '../../src/money/Page';
import { AllForm } from '../../src/payDay/AllForm';
import { PAY_DAY } from '../../src/payDay/area';
import { usePayDay } from '../../src/payDay/queries';

export default function PaySeveralScreen() {
  const { t } = useTranslation();
  const q = usePayDay();
  return (
    <Page title={t('payDay.all.title')} fallback="/pay-day">
      <Read area={PAY_DAY} q={q}>
        {({ list }) =>
          list === null ? <Note>{t('payDay.is_off')}</Note> : <AllForm list={list} />
        }
      </Read>
    </Page>
  );
}
