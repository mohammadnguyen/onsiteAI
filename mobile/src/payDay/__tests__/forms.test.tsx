/**
 * Recording that somebody was paid, and the settings (DEC-PAYDAY-001): what
 * is sent, when, and what happens when the server refuses or no answer comes.
 *
 * The real pages, request functions, query cache and words; only the server
 * is the test's. Lives under src/ because a file under app/ is a route.
 */
import { act, type ReactTestRenderer } from 'react-test-renderer';
import React from 'react';

jest.mock('expo-router', () => require('../../money/__tests__/moves').expoRouter);
jest.mock('@react-navigation/native', () => require('../../money/__tests__/moves').navigation);
jest.mock('../../siteLog/dialogs', () => require('../../money/__tests__/moves').dialogs);
jest.mock('react-native-safe-area-context', () => {
  const actual = jest.requireActual('react-native-safe-area-context');
  return { ...actual, SafeAreaView: ({ children }: { children: unknown }) => children };
});
jest.mock('@react-native-community/datetimepicker', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../../api/client', () => require('../../siteLog/__tests__/support/fakeServer'));

import type { PayDay } from '../../api/payDay';
import { initI18n, setLanguage } from '../../i18n';
import { moves } from '../../money/__tests__/moves';
import {
  calendar,
  canSave,
  day,
  field,
  problem,
  saveLabel,
  saveTwiceAtOnce,
  shortDay,
  tapDay,
  type,
  words,
} from '../../money/__tests__/support';
import { held, httpError, noSignal, server } from '../../siteLog/__tests__/support/fakeServer';
import {
  ADMIN,
  flush,
  freshCache,
  idsOf,
  linesIn,
  press,
  readAgain,
  render,
  shown,
  signIn,
  unmountAll,
} from '../../siteLog/__tests__/support/screens';
import { formatTodayLine } from '../../util/dates';
import AllScreen from '../../../app/pay-day/all';
import SettingsScreen from '../../../app/pay-day/settings';
import WorkerScreen from '../../../app/pay-day/worker/[id]';
import {
  ANN,
  BEN,
  CAL,
  NEVER_SET_UP,
  NOW,
  PAY,
  SAVE_SETTINGS,
  SETTINGS,
  TURN_OFF,
  leftOut,
  line,
  paid,
  payDay,
  payList,
  record,
} from './support';

const NO_ANSWER = () => Promise.reject(noSignal());
const CHANGED = () => Promise.reject(httpError(409, 'list_changed: changed in the meantime'));

beforeAll(async () => {
  await initI18n();
});

beforeEach(async () => {
  moves.reset({ id: 'w1' });
  server.reset();
  freshCache();
  await setLanguage('en');
  signIn(ADMIN);
});

afterEach(unmountAll);

/** From now on the server says this. */
const has = (now: PayDay): PayDay => {
  server.on(NOW, () => now);
  return now;
};
const isTicked = (tree: ReactTestRenderer, id: string): boolean =>
  shown(tree, `tick:${id}`)[0].props.accessibilityState.checked;
const answerYes = async () => {
  await act(async () => moves.ask.mock.lastCall?.[0].onConfirm());
  await flush();
};

const ANNS = line(ANN, [-11, -10, -9, -8, -7].map((n) => record(n)));
/** One more day was recorded for them since. */
const MORE = line(ANN, [...ANNS.records, record(-6)]);
const BENS = line(BEN, [record(-11), record(-10)]);
const CALS = line(CAL, [record(-11), record(-10, { rate: null })]);
const AFTER = payDay(payList(0, [BENS], [paid('p1', ANN)]));

describe('one worker was paid', () => {
  it('records nothing until the button that names them, the amount and the day is pressed', async () => {
    has(payDay(payList(0, [ANNS, BENS])));
    server.on(PAY, () => has(AFTER));
    const tree = await render(<WorkerScreen />);
    expect(linesIn(tree, 'pay-which')).toEqual([
      `Pay day is today, ${formatTodayLine(day(0), 'en')}`,
      `For work from ${shortDay(-11)} to ${shortDay(-5)}`,
    ]);
    expect(linesIn(tree, 'pay-worker')).toEqual(['5 days, 40 h']);
    expect(field(tree, 'payment-amount').value).toBe('1800');
    expect(words(tree)).toContain('$1,800 by their hours. You can change it.');
    expect(shown(tree, 'worked-day')).toHaveLength(5);
    expect(saveLabel(tree)).toBe(`Record: paid Ann $1,800 on ${shortDay(0)}`);
    expect(server.sentTo(PAY)).toEqual([]);

    await saveTwiceAtOnce(tree);
    expect(server.sentTo(PAY)).toEqual([
      {
        pay_day: day(0),
        paid_on: day(0),
        items: [
          {
            create_client_id: expect.any(String),
            worker_id: 'w1',
            seen: ANNS.seen,
            amount: '1800.00',
          },
        ],
      },
    ]);
    expect(moves.back).toHaveBeenCalledTimes(1);
    // Nothing is asked on the way out, and the page does not turn into
    // "not on the list" while it leaves.
    expect(moves.guardedWhenLeaving).toEqual([false]);
    expect(shown(tree, 'pay-gone')).toHaveLength(0);
    expect(words(tree)).toContain('Ann');
  });

  it('takes another amount and an earlier day, and no later one', async () => {
    has(payDay(payList(0, [ANNS])));
    server.on(PAY, () => AFTER);
    const tree = await render(<WorkerScreen />);
    await type(tree, 'payment-amount', '1,750.50');
    await press(tree, 'date-custom');
    await tapDay(tree, 'date-picker-native', day(1));
    expect(canSave(tree)).toBe(false);
    expect(words(tree)).toContain('That day has not come yet.');

    await press(tree, 'date-yesterday');
    expect(saveLabel(tree)).toBe(`Record: paid Ann $1,750.50 on ${shortDay(-1)}`);
    await press(tree, 'payment-save');
    expect(server.sentTo(PAY)[0]).toMatchObject({
      paid_on: day(-1),
      items: [{ amount: '1750.50' }],
    });
  });

  it('has the amount typed in when a day has no hourly rate', async () => {
    moves.params = { id: 'w3' };
    has(payDay(payList(0, [CALS])));
    server.on(PAY, () => AFTER);
    const tree = await render(<WorkerScreen />);
    expect(field(tree, 'payment-amount').value).toBe('');
    expect(words(tree)).toContain('Some attendance has no hourly rate');
    expect(canSave(tree)).toBe(false);
    await type(tree, 'payment-amount', '0');
    expect(canSave(tree)).toBe(false);
    await type(tree, 'payment-amount', '700');
    await press(tree, 'payment-save');
    expect(server.sentTo(PAY)[0]).toMatchObject({ items: [{ worker_id: 'w3', amount: '700.00' }] });
  });

  it('attendance added meanwhile: nothing is saved, then the new amount is there', async () => {
    has(payDay(payList(0, [ANNS])));
    server.on(PAY, ({ items }) =>
      (items as { seen: string }[])[0].seen === MORE.seen ? AFTER : CHANGED(),
    );
    const tree = await render(<WorkerScreen />);
    has(payDay(payList(0, [MORE])));
    await readAgain();
    await press(tree, 'payment-save');
    // It names what they had in front of them when they opened it.
    expect(server.sentTo(PAY)[0]).toMatchObject({ items: [{ seen: ANNS.seen }] });
    expect(problem(tree)).toMatch(/^The list was changed in the meantime, so nothing was saved/);
    expect(moves.back).not.toHaveBeenCalled();
    expect(field(tree, 'payment-amount').value).toBe('2160');
    expect(saveLabel(tree)).toBe(`Record: paid Ann $2,160 on ${shortDay(0)}`);

    await press(tree, 'payment-save');
    const [first, second] = server.sentTo(PAY).map((sent) => (sent.items as object[])[0]);
    expect(second).toMatchObject({ seen: MORE.seen, amount: '2160.00' });
    expect(second).toMatchObject({
      create_client_id: (first as { create_client_id: string }).create_client_id,
    });
    expect(moves.back).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['while nothing was sent yet', false],
    ['after a refusal', true],
  ])('does not turn into the form for the next pay day %s', async (_, isSent) => {
    // The same worker, and again a full week.
    const next = () => has(payDay(payList(7, [MORE])));
    has(payDay(payList(0, [ANNS])));
    server.on(PAY, () => {
      next();
      return CHANGED();
    });
    const tree = await render(<WorkerScreen />);
    await type(tree, 'payment-amount', '1500');
    if (isSent) {
      await press(tree, 'payment-save');
    } else {
      next();
      await readAgain();
    }
    expect(linesIn(tree, 'pay-gone')[0]).toMatch(/Go back and look at it as it is now\.$/);
    expect(shown(tree, 'payment-save')).toHaveLength(0);
    // Why nothing was saved still stands there.
    expect(shown(tree, 'payment-problem')).toHaveLength(isSent ? 1 : 0);
    // What was typed has no use any more: not asked about.
    expect(moves.guarded).toBe(false);
  });

  it('says so when a payment covers one of the dates already', async () => {
    const again = line(ANN, [record(-9)], { paid_before: [day(-9)] });
    has(payDay(payList(0, [again])));
    const tree = await render(<WorkerScreen />);
    expect(linesIn(tree, 'pay-paid-before')).toEqual([
      `Already paid once for ${shortDay(-9)}: check before you pay`,
    ]);
    // And what to do when that day was only recorded again.
    expect(linesIn(tree, 'pay-same-work')[0]).toMatch(/^If it is the same work, do not pay it again\./);
    expect(saveLabel(tree)).toBe(`Record: paid Ann $360 on ${shortDay(0)}`);
    unmountAll();
    freshCache();
    has(payDay(payList(0, [ANNS])));
    const other = await render(<WorkerScreen />);
    expect(shown(other, 'pay-paid-before')).toHaveLength(0);
    expect(shown(other, 'pay-same-work')).toHaveLength(0);
  });

  it('says that it is early while the pay day is still to come', async () => {
    has(payDay(payList(3, [ANNS])));
    const tree = await render(<WorkerScreen />);
    expect(linesIn(tree, 'pay-which')).toEqual([
      `Pay day ${formatTodayLine(day(3), 'en')}`,
      `For work from ${shortDay(-8)} to ${shortDay(-2)}`,
      'This pay day has not come yet. Recording somebody now means you paid them early.',
    ]);
  });

  it('an amount they typed stays theirs after a refusal', async () => {
    has(payDay(payList(0, [ANNS])));
    server.on(PAY, () => {
      has(payDay(payList(0, [MORE])));
      return CHANGED();
    });
    const tree = await render(<WorkerScreen />);
    await type(tree, 'payment-amount', '1500');
    await press(tree, 'payment-save');
    expect(field(tree, 'payment-amount').value).toBe('1500');
    expect(words(tree)).toContain('$2,160 by their hours.');
  });

  it('recorded on another phone: the form goes, and says why', async () => {
    has(payDay(payList(0, [ANNS, BENS])));
    const tree = await render(<WorkerScreen />);
    await type(tree, 'payment-amount', '1500');
    has(AFTER);
    await readAgain();
    expect(linesIn(tree, 'pay-gone')[0]).toMatch(/^This worker is not on this list any more/);
    expect(shown(tree, 'payment-save')).toHaveLength(0);
    // Whose page it was is still said.
    expect(words(tree)).toContain('Ann');
  });

  it('opened for somebody who is not on the list', async () => {
    moves.params = { id: 'nobody' };
    has(payDay(payList(0, [ANNS])));
    const tree = await render(<WorkerScreen />);
    expect(shown(tree, 'pay-gone')).toHaveLength(1);
    unmountAll();
    freshCache();
    has(payDay(null));
    expect(shown(await render(<WorkerScreen />), 'pay-gone')).toHaveLength(1);
  });

  it('no answer: what was sent stays and is sent again as it was, whatever the list says', async () => {
    has(payDay(payList(0, [ANNS, BENS])));
    server.on(PAY, NO_ANSWER);
    const tree = await render(<WorkerScreen />);
    await press(tree, 'payment-save');
    expect(problem(tree)).toMatch(/^No answer came back/);
    expect(saveLabel(tree)).toBe('Send again');
    expect(moves.guarded).toBe(true);
    expect(field(tree, 'payment-amount').editable).toBe(false);

    has(payDay(payList(0, [MORE, BENS])));
    await readAgain();
    expect(field(tree, 'payment-amount').value).toBe('1800');

    // It was recorded, and only the answer was lost: Ann is off the list.
    has(AFTER);
    await readAgain();
    expect(shown(tree, 'pay-gone')).toHaveLength(0);
    expect(field(tree, 'payment-amount').value).toBe('1800');
    server.on(PAY, () => AFTER);
    await press(tree, 'payment-save');
    const [first, second] = server.sentTo(PAY);
    expect(second).toEqual(first);
    expect(moves.back).toHaveBeenCalledTimes(1);
  });

  it('no answer: the same can still be sent when the next list is up by then', async () => {
    has(payDay(payList(0, [ANNS])));
    server.on(PAY, NO_ANSWER);
    const tree = await render(<WorkerScreen />);
    await press(tree, 'payment-save');
    has(payDay(payList(7, [MORE])));
    await readAgain();
    expect(shown(tree, 'pay-gone')).toHaveLength(0);
    server.on(PAY, () => AFTER);
    await press(tree, 'payment-save');
    const [first, second] = server.sentTo(PAY);
    expect(second).toEqual(first);
    expect(first).toMatchObject({ pay_day: day(0), items: [{ seen: ANNS.seen }] });
  });

  it('an answer that comes under another page closes the form once it is back in front', async () => {
    has(payDay(payList(0, [ANNS])));
    const answer = held<PayDay>();
    server.on(PAY, () => answer.answer);
    const tree = await render(<WorkerScreen />);
    await press(tree, 'payment-save');
    act(() => moves.loseFocus());
    await act(async () => answer.give(has(AFTER)));
    await flush();
    expect(moves.back).not.toHaveBeenCalled();
    act(() => moves.regainFocus());
    expect(moves.back).toHaveBeenCalledTimes(1);
  });

  it('asks before what was typed is lost', async () => {
    has(payDay(payList(0, [ANNS])));
    const tree = await render(<WorkerScreen />);
    expect(moves.guarded).toBe(false);
    await type(tree, 'payment-amount', '1500');
    expect(moves.guarded).toBe(true);
    act(() => moves.leave());
    expect(moves.ask.mock.lastCall?.[0].body).toBe('What you entered will be lost.');
  });
});

describe('a worker who is not paid through the list', () => {
  const LEAVE = 'POST /pay-day/workers/w1/leave-out';

  it('is taken off it after a question', async () => {
    has(payDay(payList(0, [ANNS, BENS])));
    server.on(LEAVE, () => has(payDay(payList(0, [BENS]), { left_out: [leftOut(ANN, -11)] })));
    const tree = await render(<WorkerScreen />);
    await type(tree, 'payment-amount', '1500');
    await press(tree, 'leave-out');
    expect(server.sentTo(LEAVE)).toEqual([]);
    const [question] = moves.ask.mock.lastCall ?? [];
    expect(question?.title).toBe('Leave Ann off the list from now on?');
    expect(question?.body).toContain('Attendance is recorded as before.');
    await answerYes();
    expect(server.sentTo(LEAVE)).toHaveLength(1);
    expect(moves.back).toHaveBeenCalledTimes(1);
    // The amount that was typed has no use any more: not asked about.
    expect(moves.guardedWhenLeaving).toEqual([false]);
    expect(shown(tree, 'pay-gone')).toHaveLength(0);
  });

  it('is not recorded as paid at the same time', async () => {
    has(payDay(payList(0, [ANNS])));
    server.on(LEAVE, () => held<PayDay>().answer);
    const tree = await render(<WorkerScreen />);
    await press(tree, 'leave-out');
    await answerYes();
    expect(canSave(tree)).toBe(false);
    unmountAll();

    freshCache();
    server.on(PAY, () => held<PayDay>().answer);
    const other = await render(<WorkerScreen />);
    await press(other, 'payment-save');
    expect(shown(other, 'leave-out')[0].props.disabled).toBe(true);
  });
});

describe('several were paid', () => {
  it('names every one with their amount, and records them together', async () => {
    has(payDay(payList(0, [ANNS, BENS, CALS])));
    server.on(PAY, () => has(payDay(payList(0, [CALS], [paid('p1', ANN), paid('p2', BEN)]))));
    const tree = await render(<AllScreen />);
    expect(linesIn(tree, 'tick:w1')).toEqual(['✓', 'Ann', '5 days, 40 h', '$1,800']);
    expect(linesIn(tree, 'tick:w2')).toEqual(['✓', 'Ben', '2 days, 16 h', '$720']);
    expect(idsOf(shown(tree, 'tick:'))).toEqual(['w1', 'w2']);
    expect(linesIn(tree, 'pay-all-without')).toEqual([
      'Record these one by one, because there is no amount or a day may be paid already: Cal.',
    ]);
    expect(linesIn(tree, 'pay-which')[0]).toBe(
      `Pay day is today, ${formatTodayLine(day(0), 'en')}`,
    );
    expect(saveLabel(tree)).toBe(`Record: paid 2 people $2,520 on ${shortDay(0)}`);

    await saveTwiceAtOnce(tree);
    expect(server.sentTo(PAY)).toEqual([
      {
        pay_day: day(0),
        paid_on: day(0),
        items: [
          { create_client_id: expect.any(String), worker_id: 'w1', seen: ANNS.seen, amount: '1800.00' },
          { create_client_id: expect.any(String), worker_id: 'w2', seen: BENS.seen, amount: '720.00' },
        ],
      },
    ]);
    const items = server.sentTo(PAY)[0].items as { create_client_id: string }[];
    expect(items[0].create_client_id).not.toBe(items[1].create_client_id);
    expect(moves.back).toHaveBeenCalledTimes(1);
    expect(moves.guardedWhenLeaving).toEqual([false]);
    // What was recorded stays on the page while it leaves.
    expect(shown(tree, 'pay-all-none')).toHaveLength(0);
  });

  it('leaves out who is not ticked, and has nothing to record without anybody', async () => {
    has(payDay(payList(0, [ANNS, BENS])));
    server.on(PAY, () => AFTER);
    const tree = await render(<AllScreen />);
    await press(tree, 'tick:w1');
    expect(isTicked(tree, 'w1')).toBe(false);
    expect(moves.guarded).toBe(true);
    expect(saveLabel(tree)).toBe(`Record: paid 1 person $720 on ${shortDay(0)}`);
    await press(tree, 'tick:w2');
    expect(canSave(tree)).toBe(false);
    await press(tree, 'tick:w2');
    await press(tree, 'date-yesterday');
    await press(tree, 'payment-save');
    expect(server.sentTo(PAY)).toEqual([
      { pay_day: day(0), paid_on: day(-1), items: [expect.objectContaining({ worker_id: 'w2' })] },
    ]);
  });

  it('takes no day that is still to come', async () => {
    has(payDay(payList(0, [ANNS, BENS])));
    const tree = await render(<AllScreen />);
    await press(tree, 'date-custom');
    await tapDay(tree, 'date-picker-native', day(1));
    expect(canSave(tree)).toBe(false);
    expect(words(tree)).toContain('That day has not come yet.');
  });

  it('records the list they opened, and no other without telling them', async () => {
    has(payDay(payList(0, [ANNS, BENS])));
    server.on(PAY, CHANGED);
    const tree = await render(<AllScreen />);
    has(payDay(payList(0, [MORE, BENS])));
    await readAgain();
    await press(tree, 'payment-save');
    expect(server.sentTo(PAY)[0]).toMatchObject({
      items: [{ seen: ANNS.seen }, { seen: BENS.seen }],
    });
    // They have been told, so now it is about what stands there.
    await press(tree, 'payment-save');
    expect(server.sentTo(PAY)[1]).toMatchObject({
      items: [{ seen: MORE.seen }, { seen: BENS.seen }],
    });
  });

  it.each([
    ['while nothing was sent yet', false],
    ['after a refusal', true],
  ])('does not turn into the form for the next pay day %s', async (_, isSent) => {
    const next = () => has(payDay(payList(7, [MORE, BENS])));
    has(payDay(payList(0, [ANNS, BENS])));
    server.on(PAY, () => {
      next();
      return CHANGED();
    });
    const tree = await render(<AllScreen />);
    await press(tree, 'date-yesterday');
    if (isSent) {
      await press(tree, 'payment-save');
    } else {
      next();
      await readAgain();
    }
    expect(linesIn(tree, 'pay-all-over')).toEqual([
      'The list is for another pay day now. Go back and look at it.',
    ]);
    expect(shown(tree, 'payment-save')).toHaveLength(0);
    expect(shown(tree, 'payment-problem')).toHaveLength(isSent ? 1 : 0);
    expect(moves.guarded).toBe(false);
  });

  it('leaves a worker with a date that was paid before to be looked at alone', async () => {
    const again = line(BEN, [record(-9)], { paid_before: [day(-9)] });
    has(payDay(payList(0, [ANNS, again, CALS])));
    const tree = await render(<AllScreen />);
    expect(idsOf(shown(tree, 'tick:'))).toEqual(['w1']);
    expect(linesIn(tree, 'pay-all-without')[0]).toMatch(/: Ben, Cal\.$/);
    expect(saveLabel(tree)).toBe(`Record: paid 1 person $1,800 on ${shortDay(0)}`);
  });

  it('does not tick somebody who comes onto the list while the page is open', async () => {
    has(payDay(payList(0, [ANNS])));
    const tree = await render(<AllScreen />);
    has(payDay(payList(0, [ANNS, BENS])));
    await readAgain();
    expect(isTicked(tree, 'w1')).toBe(true);
    expect(isTicked(tree, 'w2')).toBe(false);
    server.on(PAY, () => AFTER);
    await press(tree, 'tick:w2');
    await press(tree, 'payment-save');
    expect(server.sentTo(PAY)[0]).toMatchObject({
      items: [{ seen: ANNS.seen }, { seen: BENS.seen }],
    });
  });

  it('changed meanwhile: nobody is recorded, and the new amounts are there to look at', async () => {
    has(payDay(payList(0, [ANNS, BENS])));
    server.on(PAY, () => {
      has(payDay(payList(0, [MORE, BENS])));
      return CHANGED();
    });
    const tree = await render(<AllScreen />);
    await press(tree, 'payment-save');
    expect(problem(tree)).toMatch(/^The list was changed in the meantime, so nothing was saved, for nobody/);
    expect(linesIn(tree, 'tick:w1').at(-1)).toBe('$2,160');
    expect(saveLabel(tree)).toBe(`Record: paid 2 people $2,880 on ${shortDay(0)}`);
    server.on(PAY, () => AFTER);
    await press(tree, 'payment-save');
    const [first, second] = server.sentTo(PAY).map((sent) => sent.items as object[]);
    expect(second[0]).toMatchObject({ seen: MORE.seen, amount: '2160.00' });
    expect(second.map((i) => (i as { create_client_id: string }).create_client_id)).toEqual(
      first.map((i) => (i as { create_client_id: string }).create_client_id),
    );
  });

  it('no answer: the same people and amounts stay and are sent again', async () => {
    has(payDay(payList(0, [ANNS, BENS])));
    server.on(PAY, NO_ANSWER);
    const tree = await render(<AllScreen />);
    await press(tree, 'tick:w2');
    await press(tree, 'payment-save');
    // It did arrive, and by now the list is the one for the next pay day.
    has(payDay(payList(7, [BENS, CALS])));
    await readAgain();
    // What was sent is what stands here, and only that.
    expect(linesIn(tree, 'pay-which')[0]).toBe(
      `Pay day is today, ${formatTodayLine(day(0), 'en')}`,
    );
    expect(shown(tree, 'pay-all-without')).toHaveLength(0);
    expect(linesIn(tree, 'tick:')).toEqual(['✓', 'Ann', '5 days, 40 h', '$1,800']);
    expect(shown(tree, 'tick:w1')[0].props.disabled).toBe(true);
    server.on(PAY, () => AFTER);
    await press(tree, 'payment-save');
    const [first, second] = server.sentTo(PAY);
    expect(second).toEqual(first);
    expect(moves.back).toHaveBeenCalledTimes(1);
  });

  it('says so when nobody can be recorded this way', async () => {
    has(payDay(payList(0, [CALS])));
    expect(shown(await render(<AllScreen />), 'pay-all-none')).toHaveLength(1);
  });

  it('recorded on another phone meanwhile: says that nothing was saved from here', async () => {
    has(payDay(payList(0, [ANNS, BENS])));
    server.on(PAY, () => {
      has(payDay(payList(0, [], [paid('p1', ANN), paid('p2', BEN)])));
      return CHANGED();
    });
    const tree = await render(<AllScreen />);
    await press(tree, 'payment-save');
    expect(shown(tree, 'pay-all-none')).toHaveLength(1);
    expect(problem(tree)).toMatch(/so nothing was saved, for nobody on it/);
    expect(moves.guarded).toBe(false);
  });
});

describe('the settings', () => {
  /** The day fields, in the order of the page. */
  const pick = async (tree: ReactTestRenderer, index: number, iso: string) => {
    await act(async () => shown(tree, 'due-date-pick')[index].props.onPress());
    await tapDay(tree, 'due-date-picker', iso);
  };
  const choose = async (tree: ReactTestRenderer, label: string) => {
    const [tab] = tree.root.findAll(
      (n) =>
        n.props.accessibilityRole === 'tab' &&
        typeof n.props.onPress === 'function' &&
        n.findAll((x) => x.props.children === label).length > 0,
    );
    await act(async () => tab.props.onPress());
    await flush();
  };
  const running = payDay(payList(0, [ANNS]));

  it('need a first pay day, and stay in front once they are saved', async () => {
    has(NEVER_SET_UP);
    server.on(SAVE_SETTINGS, () => has(payDay(payList(6, []), { coming: [day(6)] })));
    const tree = await render(<SettingsScreen />);
    expect(linesIn(tree, 'due-date-value')).toEqual(['Not chosen yet']);
    expect(canSave(tree)).toBe(false);
    expect(linesIn(tree, 'pay-from')[0]).toMatch(/^It starts with the first days there are to pay/);
    expect(shown(tree, 'turn-off')).toHaveLength(0);

    await pick(tree, 0, day(6));
    // The weekday is what one knows a pay day by.
    expect(words(tree)).toContain(formatTodayLine(day(6), 'en'));
    await press(tree, 'payment-save');
    expect(server.sentTo(SAVE_SETTINGS)).toEqual([
      { expected_version: 0, frequency: 'weekly', up_to: 'before', next_pay_day: day(6) },
    ]);
    expect(moves.back).not.toHaveBeenCalled();
    expect(moves.guarded).toBe(false);
    expect(linesIn(tree, 'pay-day-saved')).toEqual([
      `Saved. Next pay day: ${formatTodayLine(day(6), 'en')}.`,
    ]);
    expect(canSave(tree)).toBe(false);
    // Now there is a day to count from, and a way to switch it off.
    expect(shown(tree, 'due-date-value')).toHaveLength(2);
    expect(shown(tree, 'turn-off')).toHaveLength(1);

    // The next change is about what was saved, not about how it was opened.
    await press(tree, 'pay-up-to:pay_day');
    expect(shown(tree, 'pay-day-saved')).toHaveLength(0);
    await press(tree, 'payment-save');
    expect(server.sentTo(SAVE_SETTINGS)[1]).toEqual({
      expected_version: 3,
      frequency: 'weekly',
      up_to: 'pay_day',
    });
  });

  it('leave the running pay days alone when something else is changed', async () => {
    has(running);
    server.on(SAVE_SETTINGS, () => running);
    const tree = await render(<SettingsScreen />);
    expect(linesIn(tree, 'due-date-value')).toHaveLength(2);
    expect(canSave(tree)).toBe(false);
    await pick(tree, 1, day(-30));
    await press(tree, 'payment-save');
    expect(server.sentTo(SAVE_SETTINGS)).toEqual([
      { expected_version: 3, frequency: 'weekly', up_to: 'before', counted_from: day(-30) },
    ]);
  });

  it('on pay day: the day it is stays that, and the next one is another day', async () => {
    has(running);
    server.on(SAVE_SETTINGS, () => running);
    const tree = await render(<SettingsScreen />);
    // Chosen in the calendar, but it is the one that stood there.
    await pick(tree, 0, day(0));
    await press(tree, 'pay-up-to:pay_day');
    await press(tree, 'payment-save');
    // Today is to be skipped.
    await pick(tree, 0, day(14));
    await press(tree, 'payment-save');
    expect(server.sentTo(SAVE_SETTINGS)).toEqual([
      { expected_version: 3, frequency: 'weekly', up_to: 'pay_day' },
      { expected_version: 3, frequency: 'weekly', up_to: 'before', next_pay_day: day(14) },
    ]);
  });

  it('want a new pay day for another rhythm', async () => {
    has(running);
    server.on(SAVE_SETTINGS, () => running);
    const tree = await render(<SettingsScreen />);
    expect(linesIn(tree, 'pay-up-to:before')).toEqual([
      'The full week before pay day (Monday to Sunday)',
    ]);
    await choose(tree, 'Fortnightly');
    expect(linesIn(tree, 'pay-up-to:before')).toEqual([
      'The two full weeks before pay day (Monday to Sunday)',
    ]);
    expect(linesIn(tree, 'due-date-value')[0]).toBe('Not chosen yet');
    expect(canSave(tree)).toBe(false);
    await pick(tree, 0, day(-1));
    expect(canSave(tree)).toBe(false);
    expect(words(tree)).toContain('The next pay day cannot be in the past.');
    await pick(tree, 0, day(8));
    await press(tree, 'payment-save');
    expect(server.sentTo(SAVE_SETTINGS)[0]).toEqual({
      expected_version: 3,
      frequency: 'fortnightly',
      up_to: 'before',
      next_pay_day: day(8),
    });
  });

  it('say what a monthly pay day at the end of a month means', async () => {
    const [year] = day(0).split('-').map(Number);
    has(payDay(payList(0, []), { settings: { ...SETTINGS, frequency: 'monthly' }, coming: [`${year + 1}-01-31`] }));
    expect(shown(await render(<SettingsScreen />), 'pay-month-end')).toHaveLength(1);
    unmountAll();
    freshCache();
    has(payDay(payList(0, []), { settings: { ...SETTINGS, frequency: 'monthly' }, coming: [`${year + 1}-01-28`] }));
    expect(shown(await render(<SettingsScreen />), 'pay-month-end')).toHaveLength(0);
  });

  it('changed on another phone: nothing is saved until they have been told', async () => {
    has(running);
    server.on(SAVE_SETTINGS, ({ expected_version: version }) =>
      version === 4
        ? running
        : Promise.reject(httpError(409, 'settings_changed: changed in the meantime')),
    );
    const tree = await render(<SettingsScreen />);
    await press(tree, 'pay-up-to:pay_day');
    has(payDay(payList(0, [ANNS]), { settings: { ...SETTINGS, version: 4 } }));
    await readAgain();
    await press(tree, 'payment-save');
    expect(server.sentTo(SAVE_SETTINGS)[0]).toMatchObject({ expected_version: 3 });
    expect(problem(tree)).toMatch(/^The settings were changed in the meantime, so nothing was saved/);
    await press(tree, 'payment-save');
    expect(server.sentTo(SAVE_SETTINGS)[1]).toMatchObject({ expected_version: 4 });
  });

  it('no answer: the fields are closed, and the same is sent again', async () => {
    has(running);
    server.on(SAVE_SETTINGS, NO_ANSWER);
    const tree = await render(<SettingsScreen />);
    await press(tree, 'pay-up-to:pay_day');
    await press(tree, 'payment-save');
    expect(saveLabel(tree)).toBe('Send again');
    expect(shown(tree, 'pay-up-to:before')[0].props.disabled).toBe(true);
    expect(shown(tree, 'turn-off')[0].props.disabled).toBe(true);
    server.on(SAVE_SETTINGS, () => running);
    await press(tree, 'payment-save');
    const [first, second] = server.sentTo(SAVE_SETTINGS);
    expect(second).toEqual(first);
  });

  it('switch pay day off after a question', async () => {
    has(running);
    server.on(TURN_OFF, () => has(payDay(null)));
    const tree = await render(<SettingsScreen />);
    await press(tree, 'turn-off');
    expect(moves.ask.mock.lastCall?.[0].body).toMatch(/^There is no list and no reminder any more/);
    await answerYes();
    expect(server.sentTo(TURN_OFF)).toEqual([{ expected_version: 3 }]);
    expect(moves.back).toHaveBeenCalledTimes(1);
  });

  it('switched off, only the answer was lost: it says so, and can be switched on again', async () => {
    has(running);
    server.on(TURN_OFF, NO_ANSWER);
    const tree = await render(<SettingsScreen />);
    await press(tree, 'turn-off');
    await answerYes();
    // Nobody knows yet: only the same request can be sent again.
    expect(linesIn(tree, 'turn-off')).toEqual(['Send again']);
    expect(shown(tree, 'pay-off-now')).toHaveLength(0);
    expect(shown(tree, 'pay-up-to:pay_day')[0].props.disabled).toBe(true);

    has(payDay(null, { settings: { ...SETTINGS, is_on: false, version: 4 } }));
    await readAgain();
    expect(linesIn(tree, 'pay-off-now')[0]).toMatch(/^Pay day is switched off/);
    expect(shown(tree, 'turn-off')).toHaveLength(0);
    server.on(SAVE_SETTINGS, () => has(payDay(payList(6, []), { coming: [day(6)] })));
    await pick(tree, 0, day(6));
    await press(tree, 'payment-save');
    // It was this phone that switched it off: nobody changed it in the meantime.
    expect(server.sentTo(SAVE_SETTINGS)).toEqual([
      { expected_version: 4, frequency: 'weekly', up_to: 'before', next_pay_day: day(6) },
    ]);
    expect(shown(tree, 'pay-off-now')).toHaveLength(0);
    expect(linesIn(tree, 'turn-off')).toEqual(['Switch pay day off']);
  });

  it('switching off, changed on another phone: it is about the new settings the next time', async () => {
    has(running);
    server.on(TURN_OFF, () =>
      Promise.reject(httpError(409, 'settings_changed: changed in the meantime')),
    );
    const tree = await render(<SettingsScreen />);
    // Read here before they press, but nobody told them.
    has(payDay(payList(0, [ANNS]), { settings: { ...SETTINGS, version: 4 } }));
    await readAgain();
    await press(tree, 'turn-off');
    await answerYes();
    expect(linesIn(tree, 'turn-off-problem')[0]).toMatch(/^The settings were changed/);
    await press(tree, 'turn-off');
    await answerYes();
    expect(server.sentTo(TURN_OFF)).toEqual([{ expected_version: 3 }, { expected_version: 4 }]);
  });

  it('say while it is off that the day it counts from comes with saving', async () => {
    has(payDay(null));
    const tree = await render(<SettingsScreen />);
    expect(linesIn(tree, 'pay-from')).toEqual([
      'Once this is saved, this says from which day attendance counts, and you can change it.',
    ]);
  });

  it('put a worker back, from a day they choose', async () => {
    const BACK = 'POST /pay-day/workers/w2/put-back';
    has(payDay(payList(0, [ANNS]), { left_out: [leftOut(BEN, -8), leftOut(CAL, -11)] }));
    server.on(BACK, () => has(payDay(payList(0, [ANNS, BENS]), { left_out: [leftOut(CAL, -11)] })));
    const tree = await render(<SettingsScreen />);
    expect(idsOf(shown(tree, 'left-out:'))).toEqual(['w2', 'w3']);
    await press(tree, 'put-back:w2');
    // One at a time, starting with the day the server says for each of them.
    expect(linesIn(tree, 'put-back')).toEqual([`Put back, with attendance from ${shortDay(-8)}`]);
    expect(linesIn(tree, 'left-out:w2')).toContain(
      'Attendance from before this day is not on the list.',
    );
    // The list itself starts later than that: said, before they rely on it.
    await pick(tree, 2, day(-20));
    expect(linesIn(tree, 'left-out:w2')).toContain(
      `The list starts with ${shortDay(-11)} for everybody. Nothing from before that comes onto it.`,
    );
    await pick(tree, 2, day(-10));
    await press(tree, 'put-back');
    expect(server.sentTo(BACK)).toEqual([{ counted_from: day(-10) }]);
    expect(idsOf(shown(tree, 'left-out:'))).toEqual(['w3']);
    expect(shown(tree, 'put-back')).toHaveLength(0);

    await press(tree, 'put-back:w3');
    expect(linesIn(tree, 'put-back')).toEqual([`Put back, with attendance from ${shortDay(-11)}`]);
    server.on('POST /pay-day/workers/w3/put-back', () =>
      Promise.reject(httpError(422, 'date_too_far: more than 5 years away')),
    );
    await press(tree, 'put-back');
    expect(linesIn(tree, 'put-back-problem')).toEqual(['That day is too far away.']);
  });

  it('put back, only the answer was lost: the others can be put back', async () => {
    has(payDay(payList(0, [ANNS]), { left_out: [leftOut(BEN, -11), leftOut(CAL, -11)] }));
    server.on('POST /pay-day/workers/w2/put-back', NO_ANSWER);
    const tree = await render(<SettingsScreen />);
    await press(tree, 'put-back:w2');
    await press(tree, 'put-back');
    expect(linesIn(tree, 'put-back')).toEqual(['Send again']);
    expect(shown(tree, 'put-back:w3')[0].props.disabled).toBe(true);

    has(payDay(payList(0, [ANNS, BENS]), { left_out: [leftOut(CAL, -11)] }));
    await readAgain();
    await press(tree, 'put-back:w3');
    expect(linesIn(tree, 'put-back')).toEqual([`Put back, with attendance from ${shortDay(-11)}`]);
    expect(shown(tree, 'put-back-problem')).toHaveLength(0);
  });

  it('an open calendar is closed to taps while the answer is awaited', async () => {
    has(running);
    server.on(SAVE_SETTINGS, () => held<PayDay>().answer);
    const tree = await render(<SettingsScreen />);
    await press(tree, 'pay-up-to:pay_day');
    await act(async () => shown(tree, 'due-date-pick')[0].props.onPress());
    await press(tree, 'payment-save');
    expect(calendar(tree, 'due-date-picker').disabled).toBe(true);
  });
});

it('the forms read the same in Chinese', async () => {
  await setLanguage('zh');
  has(payDay(payList(0, [ANNS, BENS])));
  expect(saveLabel(await render(<WorkerScreen />))).toBe(`记下：${shortDay(0)} 付 Ann $1,800`);
  expect(saveLabel(await render(<AllScreen />))).toBe(`记下：${shortDay(0)} 付 2 个人，一共 $2,520`);
});
