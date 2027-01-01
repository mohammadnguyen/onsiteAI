import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { recordWorkersPaid, type PayList } from '../api/payDay';
import { DatePills } from '../components/DatePills';
import { centsOf, money } from '../money/amounts';
import { Field, Problem, SaveButton } from '../money/fields';
import { Note } from '../money/Page';
import { RowCard } from '../money/RowCard';
import { useFormGuard } from '../money/useFormGuard';
import { useSeen } from '../money/useSeen';
import { newCaptureId } from '../siteLog/ids';
import { formatDayShort } from '../util/dates';
import { useOneShotBack } from '../util/navigation';
import { useToday } from '../util/useToday';
import { useSavePayDay } from './queries';
import { canBePaidTogether } from './rules';
import { TickRow } from './TickRow';
import { WhichPayDay } from './WhichPayDay';
import { namesOf } from './wording';

/**
 * Several workers were paid on one day, each what their attendance comes to.
 * Every name and amount stands above the button. All of them are recorded or
 * none; another amount is entered on the worker's own page.
 *
 * As on that page, the form is about the pay day it was opened for.
 */
export function AllForm({ list: now }: { list: PayList }) {
  const { t } = useTranslation();
  const today = useToday();
  const back = useOneShotBack('/pay-day' as never);
  const saver = useSavePayDay();
  const [payDay] = useState(now.pay_day);
  const opened = useSeen(now, saver);
  const together = now.open.filter(canBePaidTogether);
  // Whoever comes onto the list while the page is open is not ticked.
  const [ticked, setTicked] = useState(() => new Set(together.map((l) => l.worker.worker_id)));
  const [changed, setChanged] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [dayReadable, setDayReadable] = useState(true);
  // One key for each worker: sent again, nothing is recorded twice.
  const keys = useRef(new Map<string, string>());
  // What is on its way stays on the screen, whatever is read in the meantime.
  const [sent, setSent] = useState<{
    list: PayList;
    lines: typeof together;
    day: string;
  } | null>(null);
  const open = saver.phase === 'idle';
  const { list, lines, day } =
    !open && sent !== null ? sent : { list: now, lines: together, day: picked ?? today };
  const paid = lines.filter((l) => ticked.has(l.worker.worker_id));
  const toCome = day > today;
  const isOver = list.pay_day !== payDay;
  const isEmpty = lines.length === 0;
  useFormGuard((changed || picked !== null) && !isOver && !isEmpty, saver.phase);

  if (isOver || isEmpty) {
    return (
      <>
        <Problem saver={saver} />
        <Note testID={isOver ? 'pay-all-over' : 'pay-all-none'}>
          {t(isOver ? 'payDay.all.over' : 'payDay.all.none')}
        </Note>
      </>
    );
  }

  const toggle = (id: string) => {
    setChanged(true);
    setTicked((before) => {
      const now = new Set(before);
      if (!now.delete(id)) now.add(id);
      return now;
    });
  };
  const keyOf = (id: string) => {
    const key = keys.current.get(id) ?? newCaptureId();
    keys.current.set(id, key);
    return key;
  };
  const submit = () => {
    const seenOf = new Map(opened.open.map((l) => [l.worker.worker_id, l.seen]));
    const items = paid.map(({ worker: { worker_id: id }, seen, cost }) => ({
      create_client_id: keyOf(id),
      worker_id: id,
      seen: seenOf.get(id) ?? seen,
      amount: cost,
    }));
    setSent({ list, lines: paid, day });
    saver.save(
      () => recordWorkersPaid({ pay_day: payDay, paid_on: day, items }),
      back,
    );
  };
  const sum = paid.reduce((cents, l) => cents + centsOf(l.cost), 0) / 100;
  const without = list.open.filter((l) => !canBePaidTogether(l)).map((l) => l.worker);

  return (
    <>
      <WhichPayDay list={list} />
      <Note>{t('payDay.all.hint')}</Note>
      <RowCard>
        {lines.map((line) => (
          <TickRow
            key={line.worker.worker_id}
            line={line}
            amount={money(line.cost)}
            dayHours={list.default_day_hours}
            ticked={ticked.has(line.worker.worker_id)}
            onToggle={() => toggle(line.worker.worker_id)}
            disabled={!open}
          />
        ))}
      </RowCard>
      {without.length > 0 ? (
        <Note warn testID="pay-all-without">
          {t('payDay.all.without', { names: namesOf(without, t) })}
        </Note>
      ) : null}
      <Field label={t('payDay.form.paid_on')} problem={toCome ? t('money.to_come') : null}>
        <DatePills
          value={day}
          onChange={setPicked}
          onValidityChange={setDayReadable}
          disabled={!open}
          bare
        />
      </Field>
      <SaveButton
        saver={saver}
        label={
          paid.length === 0
            ? t('common.save')
            : t('payDay.all.record', {
                count: paid.length,
                amount: money(sum),
                day: formatDayShort(day, today),
              })
        }
        ready={paid.length > 0 && !toCome && dayReadable}
        onSave={submit}
      />
    </>
  );
}
