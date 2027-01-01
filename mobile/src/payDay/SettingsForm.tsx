import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import {
  savePayDaySettings,
  turnPayDayOff,
  type PayDay,
  type PayFrequency,
  type PayUpTo,
} from '../api/payDay';
import { ChangeButton } from '../money/ChangeButton';
import { Field, SaveButton } from '../money/fields';
import { Note } from '../money/Page';
import { useFormGuard } from '../money/useFormGuard';
import { useSeen } from '../money/useSeen';
import { DueDateField } from '../tasks/DueDateField';
import { Segmented } from '../ui/kit';
import { formatTodayLine } from '../util/dates';
import { useOneShotBack } from '../util/navigation';
import { useToday } from '../util/useToday';
import { Choice } from './Choice';
import { useSavePayDay } from './queries';

const FREQUENCIES: PayFrequency[] = ['weekly', 'fortnightly', 'monthly'];

/**
 * When wages are paid, and for which days. The server works out every pay day
 * and period from this; here nothing is calculated.
 */
export function SettingsForm({
  now: { settings, coming },
  saved,
  onSaved,
  children,
}: {
  now: PayDay;
  /** This is how it was just saved. */
  saved: boolean;
  /** Start again with a new form, from what was saved. */
  onSaved: () => void;
  /** What else there is to choose while pay day is on. */
  children: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const today = useToday();
  const back = useOneShotBack('/pay-day' as never);
  const saver = useSavePayDay();
  const turning = useSavePayDay();
  const version = settings?.version ?? 0;
  const versionToSave = useSeen(version, saver);
  const versionToTurnOff = useSeen(version, turning);
  const [frequencyPicked, setFrequency] = useState<PayFrequency | null>(null);
  const [dayPicked, setDay] = useState<string | null>(null);
  const [upToPicked, setUpTo] = useState<PayUpTo | null>(null);
  const [fromPicked, setFrom] = useState<string | null>(null);
  const [dayReadable, setDayReadable] = useState(true);
  const [fromReadable, setFromReadable] = useState(true);

  const isOn = settings !== null && settings.is_on;
  const frequency = frequencyPicked ?? settings?.frequency ?? 'weekly';
  const upTo = upToPicked ?? settings?.up_to ?? 'before';
  // Pay days that are running go on by themselves. Others start with a day.
  const running = isOn && frequency === settings.frequency;
  const nextDay = dayPicked ?? (running ? (coming[0] ?? null) : null);
  const inPast = nextDay !== null && nextDay < today;
  const touched = [frequencyPicked, dayPicked, upToPicked, fromPicked].some((x) => x !== null);
  // No answer came back, but what was read since says that it is off.
  const isOffNow = turning.phase === 'unsure' && !isOn;
  const notTurning = turning.phase === 'idle' || isOffNow;
  const open = saver.phase === 'idle' && notTurning;
  useFormGuard(touched && turning.phase !== 'saved', saver.phase);

  const submit = () => {
    if (nextDay === null) return;
    saver.save(
      () =>
        savePayDaySettings({
          // Switched off from here: that is no change from another phone.
          expected_version: isOffNow ? version : versionToSave,
          frequency,
          up_to: upTo,
          ...(running && nextDay === coming[0] ? null : { next_pay_day: nextDay }),
          ...(fromPicked === null ? null : { counted_from: fromPicked }),
        }),
      onSaved,
    );
  };

  return (
    <>
      <Field label={t('payDay.settings.frequency')}>
        <Segmented
          options={FREQUENCIES.map((value) => ({ value, label: t(`payDay.settings.${value}`) }))}
          value={frequency}
          onChange={setFrequency}
          disabled={!open}
          testID="pay-frequency"
        />
      </Field>
      <Field
        label={t('payDay.settings.next')}
        note={nextDay === null ? null : formatTodayLine(nextDay, i18n.language)}
        problem={inPast ? t('payDay.refused.pay_day_in_past') : null}
      >
        <DueDateField
          value={nextDay}
          onChange={setDay}
          onValidityChange={setDayReadable}
          disabled={!open}
          noneLabel={t('payDay.settings.no_day')}
          clearable={false}
        />
      </Field>
      {frequency === 'monthly' && nextDay !== null && Number(nextDay.slice(8)) > 28 ? (
        <Note testID="pay-month-end">{t('payDay.settings.month_end')}</Note>
      ) : null}
      <Field label={t('payDay.settings.up_to')}>
        <Choice
          options={[
            { value: 'before', label: t(`payDay.settings.before_${frequency}`) },
            { value: 'pay_day', label: t('payDay.settings.pay_day') },
          ]}
          value={upTo}
          onChange={setUpTo}
          disabled={!open}
          testID="pay-up-to"
        />
      </Field>
      {isOn ? (
        <Field label={t('payDay.settings.from')} note={t('payDay.settings.from_note')}>
          <DueDateField
            value={fromPicked ?? settings.counted_from}
            onChange={setFrom}
            onValidityChange={setFromReadable}
            disabled={!open}
            clearable={false}
          />
        </Field>
      ) : (
        <Note testID="pay-from">
          {t(settings === null ? 'payDay.settings.from_first' : 'payDay.settings.from_again')}
        </Note>
      )}
      <SaveButton
        saver={saver}
        label={t('common.save')}
        ready={
          nextDay !== null &&
          !inPast &&
          dayReadable &&
          fromReadable &&
          (touched || !isOn) &&
          notTurning
        }
        onSave={submit}
      />
      {saved && !touched && nextDay !== null ? (
        <Note testID="pay-day-saved">
          {t('payDay.settings.saved', { day: formatTodayLine(nextDay, i18n.language) })}
        </Note>
      ) : null}
      {isOn ? children : null}
      {isOn ? (
        <ChangeButton
          saver={turning}
          label={t('payDay.action.turn_off')}
          ask={{
            title: t('payDay.settings.turn_off_title'),
            body: t('payDay.settings.turn_off_body'),
          }}
          send={() => turnPayDayOff(versionToTurnOff)}
          done={back}
          disabled={saver.phase !== 'idle'}
          buttonTestID="turn-off"
        />
      ) : null}
      {isOffNow ? <Note testID="pay-off-now">{t('payDay.is_off')}</Note> : null}
    </>
  );
}
