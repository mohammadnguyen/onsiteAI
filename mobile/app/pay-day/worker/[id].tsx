import { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import type { PayDayLine, PayList } from '../../../src/api/payDay';
import { Note, Page, Read } from '../../../src/money/Page';
import { shownOf } from '../../../src/money/refusals';
import { PAY_DAY } from '../../../src/payDay/area';
import { usePayDay } from '../../../src/payDay/queries';
import { WorkerForm } from '../../../src/payDay/WorkerForm';

export default function PayWorkerScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = usePayDay();
  const now = shownOf(q)?.list;
  // How the worker was last on the list this page was opened for. Once it is
  // saved they are off that list, before the page has left.
  const [last, setLast] = useState<{ list: PayList; line: PayDayLine } | null>(null);
  // The list after it is about other days, and can have the same worker on it.
  const list = now && (last === null || last.list.pay_day === now.pay_day) ? now : null;
  const line = list?.open.find((l) => l.worker.worker_id === id);
  if (list && line && (last?.list !== list || last.line !== line)) setLast({ list, line });
  return (
    <Page title={last?.line.worker.display_name ?? t('payDay.title')} fallback="/pay-day">
      <Read area={PAY_DAY} q={q}>
        {() =>
          last === null ? (
            <Note testID="pay-gone">{t('payDay.form.gone')}</Note>
          ) : (
            <WorkerForm {...last} listed={line !== undefined} />
          )
        }
      </Read>
    </Page>
  );
}
