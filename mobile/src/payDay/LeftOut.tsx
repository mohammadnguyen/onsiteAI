import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { putWorkerBack, type LeftOutWorker } from '../api/payDay';
import { ActionButton } from '../money/ActionButton';
import { ChangeButton } from '../money/ChangeButton';
import { Field } from '../money/fields';
import { RowCard } from '../money/RowCard';
import { Section } from '../money/Section';
import { DueDateField } from '../tasks/DueDateField';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { formatDayShort } from '../util/dates';
import { useToday } from '../util/useToday';
import { useSavePayDay } from './queries';
import { whoIs } from './wording';

/** The workers who are not paid through the list, and the way back onto it:
 * from which day their attendance is on it is for the builder to say. */
export function LeftOut({
  workers,
  listFrom,
}: {
  workers: LeftOutWorker[];
  /** The day the list itself starts with, for everybody. */
  listFrom: string;
}) {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  const today = useToday();
  const saver = useSavePayDay();
  const [chosen, setChosen] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [readable, setReadable] = useState(true);
  // No answer came back, but whoever was put back is not in here any more.
  const settled = saver.phase === 'unsure' && !workers.some((w) => w.worker_id === chosen);
  const open = saver.phase === 'idle' || settled;
  const choose = (id: string | null) => {
    setChosen(id);
    setPicked(null);
    setReadable(true);
    saver.reset();
  };
  return (
    <Section title={t('payDay.settings.left_out')}>
      <RowCard>
        {workers.map((worker) => {
          const day = picked ?? worker.back_from;
          return (
            <View key={worker.worker_id} style={s.row} testID={`left-out:${worker.worker_id}`}>
              <View style={s.who}>
                <Text style={s.name}>{worker.display_name}</Text>
                {whoIs(worker, t).map((line) => (
                  <Text key={line} style={s.detail}>
                    {line}
                  </Text>
                ))}
              </View>
              {chosen === worker.worker_id ? (
                <>
                  <Field
                    label={t('payDay.settings.put_back_from')}
                    note={
                      day < listFrom
                        ? t('payDay.settings.list_from', { day: formatDayShort(listFrom, today) })
                        : t('payDay.settings.from_note')
                    }
                  >
                    <DueDateField
                      value={day}
                      onChange={setPicked}
                      onValidityChange={setReadable}
                      disabled={!open}
                      clearable={false}
                    />
                  </Field>
                  <ChangeButton
                    saver={saver}
                    label={t('payDay.settings.put_back_from_day', {
                      day: formatDayShort(day, today),
                    })}
                    send={() => putWorkerBack(worker.worker_id, day)}
                    done={() => choose(null)}
                    disabled={!readable}
                    buttonTestID="put-back"
                  />
                </>
              ) : (
                <ActionButton
                  label={t('payDay.action.put_back')}
                  onPress={() => choose(worker.worker_id)}
                  disabled={!open}
                  testID={`put-back:${worker.worker_id}`}
                />
              )}
            </View>
          );
        })}
      </RowCard>
    </Section>
  );
}

const base = StyleSheet.create({
  row: { paddingVertical: 12, gap: 10 },
  who: { gap: 2 },
  name: { fontSize: 15.5, fontWeight: '700', color: tokens.ink },
  detail: { fontSize: 13, color: tokens.ink3 },
});
