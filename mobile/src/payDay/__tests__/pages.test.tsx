/**
 * What the pay-day pages show (DEC-PAYDAY-001): the list that is up, what was
 * recorded before, one payment, and the line on Home.
 *
 * The real pages, request functions, query cache and words; only the server
 * is the test's. Lives under src/ because a file under app/ is a route.
 */
import { act, type ReactTestRenderer } from 'react-test-renderer';
import React from 'react';

jest.mock('expo-router', () => require('../../money/__tests__/moves').expoRouter);
jest.mock('../../siteLog/dialogs', () => require('../../money/__tests__/moves').dialogs);
jest.mock('react-native-safe-area-context', () => {
  const actual = jest.requireActual('react-native-safe-area-context');
  return { ...actual, SafeAreaView: ({ children }: { children: unknown }) => children };
});
jest.mock('../../api/client', () => require('../../siteLog/__tests__/support/fakeServer'));

import type { PayDay } from '../../api/payDay';
import { initI18n, setLanguage } from '../../i18n';
import { moves } from '../../money/__tests__/moves';
import { BUILDER, crossedOut, day, pullDown, shortDay, words } from '../../money/__tests__/support';
import { held, httpError, noSignal, server } from '../../siteLog/__tests__/support/fakeServer';
import {
  ADMIN,
  flush,
  freshCache,
  idsOf,
  linesIn,
  press,
  render,
  shown,
  signIn,
  unmountAll,
} from '../../siteLog/__tests__/support/screens';
import { formatNamedDay, formatTodayLine } from '../../util/dates';
import PayDayScreen from '../../../app/pay-day/index';
import PastScreen from '../../../app/pay-day/past';
import PaymentScreen from '../../../app/pay-day/payment/[id]';
import {
  ANN,
  BEN,
  CAL,
  NEVER_SET_UP,
  NOW,
  PAST,
  details,
  leftOut,
  line,
  paid,
  payDay,
  payList,
  record,
  worker,
} from './support';

const NO_SIGNAL = () => Promise.reject(noSignal());
const ONE = 'GET /pay-day/payments/p1';
const TAKE_BACK = 'POST /pay-day/payments/p1/take-back';

beforeAll(async () => {
  await initI18n();
});

beforeEach(async () => {
  moves.reset({ id: 'p1' });
  server.reset();
  freshCache();
  await setLanguage('en');
  signIn(ADMIN);
});

afterEach(unmountAll);

const has = (now: PayDay) => {
  server.on(NOW, () => now);
  return now;
};
const row = (tree: ReactTestRenderer, id: string) => linesIn(tree, id);
const named = (n: number) => formatNamedDay(day(n), day(0), 'en');

/** Five days of eight hours. */
const ANNS = line(ANN, [-11, -10, -9, -8, -7].map((n) => record(n)));
/** Two days, one of them without a rate. */
const BENS = line(BEN, [record(-11), record(-10, { rate: null })]);

describe('the list', () => {
  it('has a line for every worker who is still open, then who was paid', async () => {
    has(payDay(payList(0, [ANNS, BENS], [paid('p1', CAL, { amount: '900.50', days: '3.0', hours: '20.50' })])));
    const tree = await render(<PayDayScreen />);
    expect(row(tree, 'pay-list')).toEqual([
      `Pay day is today, ${formatTodayLine(day(0), 'en')}`,
      `For work from ${shortDay(-11)} to ${shortDay(-5)}`,
      '2 people to go, by their hours',
      '$1,800',
      '1 person has attendance without an hourly rate and is not in that sum.',
      '1 person paid',
      '$900.50',
    ]);
    expect(row(tree, 'line:w1')).toEqual(['Ann', '5 days, 40 h', '$1,800']);
    expect(row(tree, 'line:w2')).toEqual([
      'Ben',
      '2 days, 16 h',
      '1 entry without an hourly rate, so there is no amount',
      '$ —',
      'No hourly rate',
    ]);
    expect(row(tree, 'paid:p1')).toEqual(['Cal', '3 days, 20.5 h', '$900.50', `Paid ${shortDay(0)}`]);
    const order = shown(tree, 'line:').concat(shown(tree, 'paid:'));
    expect(idsOf(order)).toEqual(['w1', 'w2', 'p1']);

    // The first tap records nothing: it opens the page that says what would be.
    expect(row(tree, 'pay:w1')).toEqual(['Paid']);
    await press(tree, 'pay:w1');
    expect(moves.navigate).toHaveBeenLastCalledWith('/pay-day/worker/w1');
    expect(row(tree, 'pay:w2')).toEqual(['Enter amount']);
    await press(tree, 'line:w2');
    expect(moves.navigate).toHaveBeenLastCalledWith('/pay-day/worker/w2');
    await press(tree, 'paid:p1');
    expect(moves.navigate).toHaveBeenLastCalledWith('/pay-day/payment/p1');
  });

  it('says what in a line is easily a mistake', async () => {
    const records = [record(-20), record(-11, { hours: null }), record(-10, { day_fraction: '0.5', hours: null })];
    const odd = line(worker('w4', 'Dan', { note: 'the plasterer', is_active: false }), records, {
      over_a_day: [day(-10), day(-9)],
      earlier: [-20, -19, -18, -17, -16].map(day),
    });
    has(payDay(payList(-1, [odd])));
    const tree = await render(<PayDayScreen />);
    expect(row(tree, 'line:w4')).toEqual([
      'Dan',
      'the plasterer',
      'Deactivated',
      '2.5 days, 23 h',
      '2 entries without times, counted as 10 h a day',
      `More than one day recorded on ${shortDay(-10)}, ${shortDay(-9)}`,
      `Includes earlier attendance: ${shortDay(-20)}, ${shortDay(-19)}, ${shortDay(-18)} and 2 more`,
      '$1,035',
    ]);
    // Pay day has passed, so it is not called today.
    expect(row(tree, 'pay-list')[0]).toBe(`Pay day ${formatTodayLine(day(-1), 'en')}`);
  });

  it('shows no sum when none of the open ones has an amount', async () => {
    has(payDay(payList(0, [BENS])));
    const tree = await render(<PayDayScreen />);
    expect(row(tree, 'pay-list')).toContain('$ —');
    expect(words(tree)).not.toContain('$0');
  });

  it('says that a date was paid before, and has its amount entered on the page', async () => {
    const again = line(ANN, [record(-9)], { paid_before: [day(-9)] });
    const free = line(CAL, [record(-9, { rate: '0.00' })]);
    has(payDay(payList(0, [again, free])));
    const tree = await render(<PayDayScreen />);
    expect(row(tree, 'line:w1')).toEqual([
      'Ann',
      '1 day, 8 h',
      `Already paid once for ${shortDay(-9)}: check before you pay`,
      '$360',
      'Maybe paid already',
    ]);
    // A rate of 0 comes to nothing, so there is an amount to type.
    expect(row(tree, 'line:w3')).toEqual(['Cal', '1 day, 8 h', '$0']);
    expect(row(tree, 'pay:w1')).toEqual(['Paid']);
    expect(row(tree, 'pay:w3')).toEqual(['Enter amount']);
  });

  it('counts a worker once who was paid early and again for the days after that', async () => {
    const early = paid('p1', ANN, { amount: '900.00', paid_on: day(-3) });
    has(payDay(payList(0, [], [early, paid('p2', ANN, { amount: '450.00' }), paid('p3', BEN)])));
    const tree = await render(<PayDayScreen />);
    expect(row(tree, 'pay-list').slice(2)).toEqual([
      '2 people paid',
      '$3,150',
      'Everybody on this list is recorded.',
    ]);
    expect(idsOf(shown(tree, 'paid:'))).toEqual(['p1', 'p2', 'p3']);
  });

  it('offers to record several only when there are several with an amount', async () => {
    has(payDay(payList(0, [ANNS, BENS])));
    let tree = await render(<PayDayScreen />);
    expect(shown(tree, 'pay-all')).toHaveLength(0);
    unmountAll();

    // At a rate of 0 there is nothing to fill in either.
    const free = line(CAL, [record(-9, { rate: '0.00' })]);
    has(payDay(payList(0, [ANNS, free])));
    freshCache();
    tree = await render(<PayDayScreen />);
    expect(shown(tree, 'pay-all')).toHaveLength(0);
    unmountAll();

    // One who may be paid already is looked at alone.
    has(payDay(payList(0, [ANNS, line(CAL, [record(-9)], { paid_before: [day(-9)] })])));
    freshCache();
    tree = await render(<PayDayScreen />);
    expect(shown(tree, 'pay-all')).toHaveLength(0);
    unmountAll();

    has(payDay(payList(0, [ANNS, line(CAL, [record(-9)])])));
    freshCache();
    tree = await render(<PayDayScreen />);
    await press(tree, 'pay-all');
    expect(moves.navigate).toHaveBeenLastCalledWith('/pay-day/all');
  });

  it.each([
    ['while its days are not over', 5, 1],
    ['once they are over', 4, 0],
  ])('says that attendance can still come %s', async (_, n, said) => {
    has(payDay(payList(n, [ANNS])));
    const tree = await render(<PayDayScreen />);
    expect(shown(tree, 'pay-list-running')).toHaveLength(said);
  });

  it('says that a pay day is still to come, below what was recorded last', async () => {
    const before = { pay_day: day(-3), people: 2, amount: '2700.00' };
    const order = (tree: ReactTestRenderer) =>
      tree.root
        .findAll((n) => ['pay-day-past', 'pay-list'].includes(n.props.testID as string))
        .map((n) => n.props.testID as string)
        .filter((id, i, all) => id !== all[i - 1]);
    has(payDay(payList(4, [ANNS]), { before }));
    let tree = await render(<PayDayScreen />);
    expect(order(tree)).toEqual(['pay-day-past', 'pay-list']);
    expect(row(tree, 'pay-day-past')[0]).toBe(`Last pay day: ${named(-3)}, 2 people, $2,700`);
    expect(row(tree, 'pay-list')).toContain(
      'This pay day has not come yet. Recording somebody now means you paid them early.',
    );
    unmountAll();

    // Nobody to pay early, and nothing recorded before it.
    has(payDay(payList(4, [])));
    freshCache();
    tree = await render(<PayDayScreen />);
    expect(order(tree)).toEqual(['pay-list', 'pay-day-past']);
    expect(words(tree)).not.toContain('has not come yet');
    unmountAll();

    // Once it has come it is about this one.
    has(payDay(payList(0, [ANNS]), { before }));
    freshCache();
    tree = await render(<PayDayScreen />);
    expect(order(tree)).toEqual(['pay-list', 'pay-day-past']);
    expect(words(tree)).not.toContain('has not come yet');
  });

  it('tells "all are done" from "there is nobody"', async () => {
    has(payDay(payList(3, [], [paid('p1', ANN)])));
    let tree = await render(<PayDayScreen />);
    expect(row(tree, 'pay-list-empty')).toEqual(['Everybody on this list is recorded.']);
    unmountAll();

    has(payDay(payList(3, [])));
    freshCache();
    tree = await render(<PayDayScreen />);
    expect(row(tree, 'pay-list-empty')[0]).toMatch(/^No attendance to pay for right now/);
  });

  it('leads to the pay day before it, and to the settings', async () => {
    has(payDay(payList(0, [ANNS]), { before: { pay_day: day(-7), people: 3, amount: '4250.00' } }));
    const tree = await render(<PayDayScreen />);
    expect(row(tree, 'pay-day-past')[0]).toBe(`Last pay day: ${named(-7)}, 3 people, $4,250`);
    // The day attendance counts from was for the first list to say.
    expect(shown(tree, 'pay-day-from')).toHaveLength(0);
    await press(tree, 'pay-day-past');
    expect(moves.navigate).toHaveBeenLastCalledWith('/pay-day/past');
    await press(tree, 'pay-day-settings');
    expect(moves.navigate).toHaveBeenLastCalledWith('/pay-day/settings');
  });

  it('says on the first list from which day attendance counts, and who is left out', async () => {
    has(payDay(payList(0, [ANNS]), { left_out: [leftOut(BEN, -11), leftOut(CAL, -11)] }));
    const tree = await render(<PayDayScreen />);
    expect(row(tree, 'pay-day-past')[0]).toBe('Past pay days');
    expect(row(tree, 'pay-day-from')[0]).toBe(
      `Attendance from before ${shortDay(-11)} is not on the list. You can change that in the settings.`,
    );
    expect(row(tree, 'pay-day-left-out')[0]).toMatch(/^Not on the list: Ben, Cal\./);
    expect(words(tree)).toContain('No tax is taken off and super is not in them.');
    expect(words(tree)).toContain('Recording a payment here writes no expense.');
  });

  it('explains itself while it was never set up, and says so when it is off', async () => {
    has(NEVER_SET_UP);
    let tree = await render(<PayDayScreen />);
    expect(row(tree, 'pay-day-intro')[0]).toMatch(/^Choose when wages are paid/);
    expect(shown(tree, 'pay-day-past')).toHaveLength(0);
    await press(tree, 'pay-day-settings');
    expect(moves.navigate).toHaveBeenLastCalledWith('/pay-day/settings');
    unmountAll();

    has(payDay(null));
    freshCache();
    tree = await render(<PayDayScreen />);
    expect(row(tree, 'pay-day-off')[0]).toMatch(/^Pay day is switched off/);
    expect(row(tree, 'pay-day-settings')).toEqual(['Switch it on again']);
    // What was recorded stays within reach.
    expect(shown(tree, 'pay-day-past')).toHaveLength(1);
  });

  it('reads the same in Chinese', async () => {
    await setLanguage('zh');
    has(
      payDay(payList(0, [ANNS, BENS], [paid('p1', CAL)]), {
        before: { pay_day: day(-7), people: 3, amount: '4250.00' },
      }),
    );
    const tree = await render(<PayDayScreen />);
    expect(row(tree, 'pay-list')).toEqual([
      `今天是发薪日，${formatTodayLine(day(0), 'zh')}`,
      `发 ${shortDay(-11)} 到 ${shortDay(-5)} 的工时`,
      '还有 2 个人，按工时',
      '$1,800',
      '里面 1 个人有工时没填时薪，没算进去。',
      '付了 1 个人',
      '$1,800',
    ]);
    expect(row(tree, 'line:w2')).toEqual([
      'Ben',
      '2 天，16 小时',
      '1 条工时没填时薪，算不出金额',
      '$ —',
      '没填时薪',
    ]);
    expect(row(tree, 'paid:p1')).toEqual(['Cal', '5 天，40 小时', '$1,800', `已付 ${shortDay(0)}`]);
    expect(row(tree, 'pay-day-past')[0]).toBe(
      `上一次：${formatNamedDay(day(-7), day(0), 'zh')}，3 个人，$4,250`,
    );
  });
});

describe('when it cannot be read', () => {
  it('stays as it was, marked as older, and starts with a way to try again', async () => {
    server.on(NOW, NO_SIGNAL);
    const tree = await render(<PayDayScreen />);
    expect(shown(tree, 'pay-list')).toHaveLength(0);
    has(payDay(payList(0, [ANNS])));
    await press(tree, 'payments-problem-refresh');
    expect(shown(tree, 'line:w1')).toHaveLength(1);

    server.on(NOW, NO_SIGNAL);
    await pullDown(tree);
    expect(shown(tree, 'payments-older')).toHaveLength(1);
    expect(shown(tree, 'line:w1')).toHaveLength(1);
  });

  it.each([
    [403, 'Admin access required', 'Only an admin can see and change pay day.'],
    [404, 'Not Found', 'The server does not have this yet.'],
  ])('a %s says why, and shows nothing', async (status, detail, said) => {
    const no = () => Promise.reject(httpError(status, detail));
    server.on(NOW, no);
    let tree = await render(<PayDayScreen />);
    expect(linesIn(tree, 'payments-problem')).toEqual([said]);
    unmountAll();

    // Nor what was read while the server still allowed it.
    freshCache();
    has(payDay(payList(0, [ANNS])));
    tree = await render(<PayDayScreen />);
    expect(shown(tree, 'line:w1')).toHaveLength(1);
    server.on(NOW, no);
    await pullDown(tree);
    expect(shown(tree, 'line:w1')).toHaveLength(0);
    expect(linesIn(tree, 'payments-problem')).toEqual([said]);
  });
});

describe('past pay days', () => {
  const page = (payments: unknown[], more = false) => ({ payments, more });

  it('stand under their day, the ones taken back crossed out', async () => {
    const undone = paid('p3', ANN, {
      pay_day: day(-7),
      paid_on: day(-7),
      amount: '1700.00',
      taken_back_at: `${day(-6)}T01:00:00Z`,
      taken_back_by: BUILDER,
    });
    server.on(PAST, () =>
      page([
        paid('p1', ANN),
        paid('p2', BEN, { changed: true }),
        undone,
        paid('p4', ANN, { pay_day: day(-7), paid_on: day(-5) }),
      ]),
    );
    const tree = await render(<PastScreen />);
    const text = words(tree);
    expect(text.indexOf(`Pay day ${named(0)}`)).toBeLessThan(text.indexOf(`Pay day ${named(-7)}`));
    expect(idsOf(shown(tree, 'paid:'))).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(row(tree, 'paid:p2')).toContain('Attendance changed after it was recorded');
    expect(row(tree, 'paid:p3')).toEqual(['Ann', '5 days, 40 h', '$1,700', 'Taken back']);
    expect(crossedOut(tree, 'paid:')).toEqual(['$1,700']);
    expect(row(tree, 'paid:p4')).toEqual(['Ann', '5 days, 40 h', '$1,800', `Paid ${shortDay(-5)}`]);
    expect(shown(tree, 'past-more')).toHaveLength(0);
  });

  it('come a part at a time, and what is there stays when the next part fails', async () => {
    const first = page([paid('p1', ANN), paid('p2', ANN, { pay_day: day(-7) })], true);
    const second = page([paid('p5', BEN, { pay_day: day(-14) })]);
    let signal = false;
    server.on(PAST, ({ before }) => {
      if (before === undefined) return first;
      return signal ? second : NO_SIGNAL();
    });
    const tree = await render(<PastScreen />);
    await press(tree, 'past-more');
    expect(idsOf(shown(tree, 'paid:'))).toEqual(['p1', 'p2']);
    expect(shown(tree, 'payments-older')).toHaveLength(1);

    signal = true;
    await press(tree, 'past-more');
    expect(idsOf(shown(tree, 'paid:'))).toEqual(['p1', 'p2', 'p5']);
    expect(server.sentTo(PAST).at(-1)).toEqual({ before: day(-7) });
    expect(shown(tree, 'past-more')).toHaveLength(0);
    expect(shown(tree, 'payments-older')).toHaveLength(0);
  });

  it('are asked for once, however often the button is pressed', async () => {
    const answer = held<unknown>();
    server.on(PAST, ({ before }) => (before ? answer.answer : page([paid('p1', ANN)], true)));
    const tree = await render(<PastScreen />);
    expect(linesIn(tree, 'past-more')).toEqual(['Older ones']);
    await press(tree, 'past-more');
    expect(linesIn(tree, 'past-more')).toEqual(['Loading…']);
    expect(shown(tree, 'past-more')[0].props.disabled).toBe(true);
    await act(async () => answer.give(page([])));
    await flush();
    expect(shown(tree, 'past-more')).toHaveLength(0);
  });

  it('say so when there are none', async () => {
    server.on(PAST, () => page([]));
    const tree = await render(<PastScreen />);
    expect(linesIn(tree, 'past-none')).toEqual(['Nothing recorded yet.']);
  });
});

describe('one payment', () => {
  const P1 = paid('p1', ANN, { pay_day: day(-7), paid_on: day(-6), amount: '1750.00' });
  const DAYS = [record(-18), record(-17, { hours: null, rate: null })];

  it('stands next to the attendance it covers', async () => {
    server.on(ONE, () => details(P1, DAYS));
    const tree = await render(<PaymentScreen />);
    expect(row(tree, 'pay-record')).toEqual([
      '$1,750',
      `Paid ${shortDay(-6)}`,
      `Pay day ${named(-7)}`,
      '5 days, 40 h',
      '$1,800 by their hours at the time',
      `Entered by Alex Admin, ${new Date(P1.created_at).toLocaleString()}`,
    ]);
    expect(row(tree, 'worked-day')).toEqual([
      `${named(-18)} · Smith House`,
      '1 day, 8 h · $45 an hour',
      `${named(-17)} · Smith House`,
      '1 day, no times, counted as 10 h · No hourly rate',
    ]);
    expect(shown(tree, 'pay-changed')).toHaveLength(0);
  });

  it('shows what became of the attendance as days and hours, never as money', async () => {
    server.on(ONE, () =>
      details({ ...P1, changed: true, attendance_cost: null }, [
        { ...record(-18), changed: true, now: { day_fraction: '0.5', hours: '4.00' } },
        { ...record(-17), changed: true, now: { day_fraction: '1.0', hours: null } },
        { ...record(-16), changed: true, now: null },
        record(-15),
      ]),
    );
    const tree = await render(<PaymentScreen />);
    expect(words(tree)).toContain('Some attendance had no hourly rate');
    expect(row(tree, 'worked-day').filter((_, i) => ![0, 1, 3, 4, 6, 7].includes(i))).toEqual([
      'Now: 0.5 days, 4 h',
      'Now: 1 day, no times, counted as 10 h',
      'This attendance was deleted later',
      `${named(-15)} · Smith House`,
      '1 day, 8 h · $45 an hour',
    ]);
    expect(row(tree, 'pay-changed')[0]).toMatch(/^Attendance was changed after this was recorded/);
    expect(words(tree).match(/\$[\d,.]+/g)).toEqual(['$1,750', '$45', '$45', '$45', '$45']);
  });

  it('is taken back after a question, and the page is left', async () => {
    server.on(ONE, () => details(P1, DAYS));
    server.on(TAKE_BACK, () => {
      // It cannot be read again, and here it would go on standing as paid.
      server.on(ONE, NO_SIGNAL);
      return payDay(payList(-7, [ANNS]));
    });
    const tree = await render(<PaymentScreen />);
    await press(tree, 'take-back');
    expect(server.sentTo(TAKE_BACK)).toEqual([]);
    const [question] = moves.ask.mock.calls[0];
    expect(question.title).toBe('Take back: paid Ann $1,750?');
    expect(question.body).toBe('This attendance goes back on the list. The record stays, crossed out.');

    await act(async () => question.onConfirm());
    await flush();
    expect(server.sentTo(TAKE_BACK)).toHaveLength(1);
    expect(moves.back).toHaveBeenCalledTimes(1);
  });

  it('that was taken back stays on record, crossed out', async () => {
    const undone = { taken_back_at: `${day(0)}T02:00:00Z`, taken_back_by: BUILDER };
    server.on(ONE, () => details({ ...P1, ...undone }, DAYS));
    const tree = await render(<PaymentScreen />);
    expect(row(tree, 'pay-record')).toContain('Taken back');
    expect(row(tree, 'pay-record').at(-1)).toMatch(/^Taken back by Alex Admin/);
    expect(crossedOut(tree, 'pay-record')).toEqual(['$1,750']);
    expect(row(tree, 'pay-taken-back')).toEqual(['Taken back. It does not count.']);
    expect(shown(tree, 'take-back')).toHaveLength(0);
  });

  it('without an answer: sends the very same again, until the page shows how it went', async () => {
    let p = details(P1, DAYS);
    server.on(ONE, () => p);
    server.on(TAKE_BACK, NO_SIGNAL);
    const tree = await render(<PaymentScreen />);
    await press(tree, 'take-back');
    await act(async () => moves.ask.mock.calls[0][0].onConfirm());
    await flush();
    expect(linesIn(tree, 'take-back')).toEqual(['Send again']);
    expect(linesIn(tree, 'take-back-problem')[0]).toMatch(/^No answer came back, so it may or may not be saved/);
    await press(tree, 'take-back');
    // Without a question: it was answered.
    expect(moves.ask).toHaveBeenCalledTimes(1);
    expect(server.sentTo(TAKE_BACK)).toHaveLength(2);

    p = { ...p, taken_back_at: `${day(0)}T02:00:00Z`, taken_back_by: BUILDER };
    await pullDown(tree);
    expect(shown(tree, 'take-back')).toHaveLength(0);
    expect(shown(tree, 'take-back-problem')).toHaveLength(0);
  });

  it('that is not there any more says so', async () => {
    server.on(ONE, () => Promise.reject(httpError(404, 'payment_not_found: no such payment')));
    const tree = await render(<PaymentScreen />);
    expect(linesIn(tree, 'payments-problem')).toEqual(['This payment could not be found.']);
  });

  it('cannot be taken back twice while the first try is on its way', async () => {
    server.on(ONE, () => details(P1, DAYS));
    const answer = held<PayDay>();
    server.on(TAKE_BACK, () => answer.answer);
    const tree = await render(<PaymentScreen />);
    await press(tree, 'take-back');
    await act(async () => moves.ask.mock.calls[0][0].onConfirm());
    await flush();
    expect(shown(tree, 'take-back')[0].props.disabled).toBe(true);
    expect(linesIn(tree, 'take-back')).toEqual(['Saving…']);
  });
});
