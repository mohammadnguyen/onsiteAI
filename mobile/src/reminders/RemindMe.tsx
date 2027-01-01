import { useEffect, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { ActionButton } from '../money/ActionButton';
import { Note } from '../money/Page';
import { RowCard } from '../money/RowCard';
import { useAuthStore } from '../store/auth';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { dateToISO, formatNamedDay } from '../util/dates';
import { openPhoneSettings } from './phone';
import { ahead, timeOf, type Moment, type ReminderKind } from './plan';
import { choiceOf, useReminders } from './store';
import { TimeField } from './TimeField';

/**
 * Whether this phone reminds the builder, and at what time (DEC-PAYDAY-001).
 * Below it stands what the phone says about that: whether it allows it, and
 * when the next one really comes.
 */
export function RemindMe({ kind }: { kind: ReminderKind }) {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  const userId = useAuthStore((st) => st.userId);
  const { choices, permission, look, choose, ask } = useReminders();
  useEffect(() => void look(), [look]);

  if (choices === null || permission === null || userId === null) return null;
  if (permission === 'none') return <Note testID="remind-none">{t('reminders.only_iphone')}</Note>;

  const { on, time } = choiceOf(choices, userId, kind);
  const turn = (to: boolean) => {
    void choose(userId, kind, { on: to });
    if (to) void ask();
  };
  return (
    <View style={s.all}>
      <RowCard>
        <View style={s.row}>
          <Text style={s.label}>{t('reminders.switch')}</Text>
          <Switch
            value={on}
            onValueChange={turn}
            trackColor={{ true: tokens.primary }}
            accessibilityLabel={t('reminders.switch')}
            testID="remind-switch"
          />
        </View>
        {on ? (
          <View style={s.row}>
            <Text style={s.label}>{t('reminders.time')}</Text>
            <TimeField
              value={time}
              onChange={(to) => void choose(userId, kind, { time: to })}
              label={t('reminders.time')}
              pickerTestID="remind-time"
            />
          </View>
        ) : null}
      </RowCard>
      {on ? <Standing kind={kind} /> : null}
      <Note>{t(`reminders.about.${kind}`)}</Note>
    </View>
  );
}

const LOOK_EVERY_MS = 5_000;

/** The day and the time of day, from one look, and kept right while the page
 * stays open: once a reminder has come, it is not the next one any more. */
function useNow(): Moment {
  const [, setMinute] = useState(0);
  useEffect(() => {
    const look = () => setMinute(Math.floor(Date.now() / 60_000));
    const timer = setInterval(look, LOOK_EVERY_MS);
    return () => clearInterval(timer);
  }, []);
  const now = new Date();
  return { day: dateToISO(now), time: timeOf(now) };
}

function Standing({ kind }: { kind: ReminderKind }) {
  const { t, i18n } = useTranslation();
  const { permission, planned, failed, ask } = useReminders();
  const { day: today, time } = useNow();

  if (permission === 'not_asked') {
    return (
      <>
        <Note warn testID="remind-standing">
          {t('reminders.not_asked')}
        </Note>
        <ActionButton label={t('reminders.allow')} onPress={() => void ask()} testID="remind-allow" />
      </>
    );
  }
  if (permission === 'denied') {
    return (
      <>
        <Note warn testID="remind-standing">
          {t('reminders.denied')}
        </Note>
        <ActionButton
          label={t('reminders.phone_settings')}
          onPress={openPhoneSettings}
          testID="remind-phone-settings"
        />
      </>
    );
  }
  if (failed[kind]) {
    return (
      <Note warn testID="remind-standing">
        {t('reminders.failed')}
      </Note>
    );
  }
  if (planned === null) return null;
  const ofThisKind = planned.filter((p) => p.kind === kind);
  const [next] = ahead(ofThisKind, today, time);
  return (
    <Note testID="remind-standing">
      {next
        ? t('reminders.next', {
            day:
              next.day === today
                ? t('reminders.today')
                : formatNamedDay(next.day, today, i18n.language),
            time: next.time,
          })
        : t('reminders.none')}
    </Note>
  );
}

const base = StyleSheet.create({
  all: { gap: 8 },
  row: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
  },
  label: { flex: 1, fontSize: 14.5, fontWeight: '600', color: tokens.ink },
});
