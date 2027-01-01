import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Page, Read } from '../../src/money/Page';
import { PAY_DAY } from '../../src/payDay/area';
import { LeftOut } from '../../src/payDay/LeftOut';
import { usePayDay } from '../../src/payDay/queries';
import { SettingsForm } from '../../src/payDay/SettingsForm';
import { RemindMe } from '../../src/reminders/RemindMe';

export default function PayDaySettingsScreen() {
  const { t } = useTranslation();
  const q = usePayDay();
  const [saves, setSaves] = useState(0);
  return (
    <Page title={t('payDay.settings.title')} fallback="/pay-day">
      <Read area={PAY_DAY} q={q}>
        {(now) => (
          <>
            <SettingsForm
              key={saves}
              now={now}
              saved={saves > 0}
              onSaved={() => setSaves((n) => n + 1)}
            >
              <RemindMe kind="payDay" />
            </SettingsForm>
            {now.settings !== null && now.left_out.length > 0 ? (
              <LeftOut workers={now.left_out} listFrom={now.settings.counted_from} />
            ) : null}
          </>
        )}
      </Read>
    </Page>
  );
}
