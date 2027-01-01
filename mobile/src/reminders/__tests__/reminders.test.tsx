/**
 * The phone reminds the builder (DEC-PAYDAY-001, DEC-CLIENT-PAY-001): what it
 * holds after each thing that can happen to a list, to the switch, to what the
 * phone allows, and to who is signed in.
 *
 * The real pages, request functions, query cache, storage and words; the server
 * and the iPhone are the test's. The clock stands still: it is Wednesday 10
 * March 2027, ten in the morning.
 */
import { act, type ReactTestRenderer } from 'react-test-renderer';
import React from 'react';
import { AppState, Linking } from 'react-native';

jest.mock('expo-notifications', () => require('./iphone').notifications);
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

import AsyncStorage from '@react-native-async-storage/async-storage';

import type { OpenClientPayments } from '../../api/clientPayments';
import type { PayDay } from '../../api/payDay';
import { payment } from '../../clientPayments/__tests__/support';
import { initI18n, setLanguage } from '../../i18n';
import { moves } from '../../money/__tests__/moves';
import { day, words } from '../../money/__tests__/support';
import { ANN, NEVER_SET_UP, NOW, line, payDay, payList, record } from '../../payDay/__tests__/support';
import { httpError, noSignal, server } from '../../siteLog/__tests__/support/fakeServer';
import {
  ADMIN,
  WORKER,
  flush,
  freshCache,
  linesIn,
  press,
  readAgain,
  render,
  shown,
  signIn,
  unmountAll,
} from '../../siteLog/__tests__/support/screens';
import { useAuthStore } from '../../store/auth';
import { resetSessionState } from '../../store/session';
import ClientPaymentsScreen from '../../../app/client-payments/index';
import PayDaySettingsScreen from '../../../app/pay-day/settings';
import { Reminders } from '../Reminders';
import { useReminders } from '../store';
import { iphone } from './iphone';

const OPEN = 'GET /client-payments';
const NO_SIGNAL = () => Promise.reject(noSignal());

const front = new Set<(state: string) => void>();
/** The app comes to the front again. */
async function comeBack(): Promise<void> {
  await act(async () => front.forEach((tell) => tell('active')));
  await settle();
}

/** Until the phone has kept what was chosen, and has answered everything. */
async function settle(): Promise<void> {
  await flush();
  await act(async () => {
    // Its storage writes on a timer (jest.setup.js); this one fires later.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  for (let i = 0; i < 5; i += 1) await flush();
}

const FRIDAY = '2027-03-12';
const weekly = (...coming: string[]): PayDay =>
  payDay(payList(2, [line(ANN, [record(-3)])]), { coming });
const open = (...payments: OpenClientPayments['payments']) => ({
  payments,
  jobs_without_payments: [],
});

function app(page: React.ReactElement | null) {
  return (
    <>
      <Reminders />
      {page}
    </>
  );
}

const PAY = <PayDaySettingsScreen />;
const CLIENTS = <ClientPaymentsScreen />;

async function start(page: React.ReactElement | null): Promise<ReactTestRenderer> {
  const tree = await render(app(page));
  await settle();
  return tree;
}

/** The app was closed and is started again. */
async function restart(page: React.ReactElement | null): Promise<ReactTestRenderer> {
  unmountAll();
  freshCache();
  useReminders.setState({ choices: null, permission: null, planned: null, failed: {} });
  return start(page);
}

const toggle = (tree: ReactTestRenderer) =>
  shown(tree, 'remind-switch')[0].props as { value: boolean; onValueChange: (to: boolean) => void };
async function turn(tree: ReactTestRenderer, to: boolean): Promise<void> {
  await act(async () => toggle(tree).onValueChange(to));
  await settle();
}
async function setTime(tree: ReactTestRenderer, hour: number, minute: number): Promise<void> {
  const { onChange } = shown(tree, 'remind-time')[0].props;
  await act(async () => onChange({ type: 'set' }, new Date(2000, 0, 1, hour, minute)));
  await settle();
}
const standing = (tree: ReactTestRenderer) => linesIn(tree, 'remind-standing').join('');

const REAL = [
  'setImmediate',
  'clearImmediate',
  'setTimeout',
  'clearTimeout',
  'nextTick',
  'queueMicrotask',
  'performance',
] as const;
/** Ten in the morning, and it stays ten: the intervals of the pages are real. */
const standStill = () =>
  jest.useFakeTimers({
    now: new Date(2027, 2, 10, 10, 0),
    doNotFake: [...REAL, 'setInterval', 'clearInterval'],
  });
/** From ten in the morning the clock goes on when the test says so. */
const letItGo = (from = new Date(2027, 2, 10, 10, 0)) =>
  jest.useFakeTimers({ now: from, doNotFake: [...REAL] });
async function minutesLater(minutes: number): Promise<void> {
  await act(async () => void jest.advanceTimersByTime(minutes * 60_000));
  await settle();
}

beforeAll(async () => {
  standStill();
  await initI18n();
});
afterAll(() => jest.useRealTimers());

beforeEach(async () => {
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, tell) => {
    front.add(tell as never);
    return { remove: () => front.delete(tell as never) } as never;
  });
  moves.reset();
  server.reset();
  iphone.reset();
  await AsyncStorage.clear();
  useReminders.setState({ choices: null, permission: null, planned: null, failed: {} });
  freshCache();
  await setLanguage('en');
  signIn(ADMIN);
  server.on(NOW, () => weekly(FRIDAY, '2027-03-19'));
  server.on(OPEN, () => open());
});
afterEach(async () => {
  unmountAll();
  await settle();
  jest.restoreAllMocks();
});

describe('switching it on', () => {
  it('is off at first, and nothing is asked of the phone', async () => {
    const tree = await start(PAY);
    expect(toggle(tree).value).toBe(false);
    expect(shown(tree, 'remind-time')).toHaveLength(0);
    expect(standing(tree)).toBe('');
    expect(iphone.asked).toBe(0);
    expect(iphone.moments()).toEqual([]);
    // What the switch is for stands there all the same.
    expect(words(tree)).toMatch(/reminds you on pay day/);
  });

  it('stands on from the tap, before the phone has kept it', async () => {
    const tree = await start(PAY);
    act(() => toggle(tree).onValueChange(true));
    expect(toggle(tree).value).toBe(true);
    await settle();
    expect(toggle(tree).value).toBe(true);
  });

  it('lets iOS ask once, and plans every pay day ahead at three', async () => {
    const tree = await start(PAY);
    await turn(tree, true);
    expect(iphone.asked).toBe(1);
    expect(iphone.says()).toEqual([
      '2027-03-12 15:00 Pay day today: Open Forey to see the list',
      '2027-03-19 15:00 Pay day today: Open Forey to see the list',
    ]);
    expect(standing(tree)).toBe('Next one: Fri 12/3, 15:00.');
  });

  it('says so in Chinese as well', async () => {
    const tree = await start(PAY);
    await turn(tree, true);
    await act(async () => setLanguage('zh'));
    await settle();
    expect(iphone.says()[0]).toBe('2027-03-12 15:00 今天发工资: 打开 Forey 看名单');
    expect(standing(tree)).toBe('下一次：周五 12/3 15:00。');
    server.on(NOW, () => weekly('2027-03-10'));
    await readAgain();
    await settle();
    expect(standing(tree)).toBe('下一次：今天 15:00。');
  });

  it('is there again after the app was closed', async () => {
    await turn(await start(PAY), true);
    const tree = await restart(PAY);
    expect(toggle(tree).value).toBe(true);
    expect(iphone.moments()).toEqual(['2027-03-12 15:00', '2027-03-19 15:00']);
    expect(iphone.asked).toBe(1);
  });

  it('is for this account on this phone only', async () => {
    await turn(await start(PAY), true);
    unmountAll();
    resetSessionState();
    signIn({ ...ADMIN, user_id: 'user-partner' });
    const tree = await restart(PAY);
    expect(toggle(tree).value).toBe(false);
    expect(iphone.moments()).toEqual([]);
  });
});

describe('the time', () => {
  it('moves every one of them, and is kept', async () => {
    const tree = await start(PAY);
    await turn(tree, true);
    await setTime(tree, 7, 5);
    expect(iphone.moments()).toEqual(['2027-03-12 07:05', '2027-03-19 07:05']);
    expect(standing(tree)).toBe('Next one: Fri 12/3, 07:05.');
    const again = await restart(PAY);
    const picked = shown(again, 'remind-time')[0].props.value as Date;
    expect([picked.getHours(), picked.getMinutes()]).toEqual([7, 5]);
  });

  it('that has passed today is not planned for today', async () => {
    server.on(NOW, () => weekly('2027-03-10', '2027-03-17'));
    const tree = await start(PAY);
    await turn(tree, true);
    expect(iphone.moments()).toEqual(['2027-03-10 15:00', '2027-03-17 15:00']);
    expect(standing(tree)).toBe('Next one: today, 15:00.');
    await setTime(tree, 9, 0);
    expect(iphone.moments()).toEqual(['2027-03-17 09:00']);
    expect(standing(tree)).toBe('Next one: Wed 17/3, 09:00.');
  });

  it('stays the chosen one when the small window of the time closes', async () => {
    const tree = await start(PAY);
    await turn(tree, true);
    // Both come before anything is drawn again, and closing it reports the time
    // that was drawn last.
    const { onChange, value } = shown(tree, 'remind-time')[0].props;
    await act(async () => {
      onChange({ type: 'set' }, new Date(2000, 0, 1, 10, 20));
      onChange({ type: 'dismissed' }, value);
    });
    await settle();
    expect(iphone.moments()).toEqual(['2027-03-12 10:20', '2027-03-19 10:20']);
    expect(standing(tree)).toBe('Next one: Fri 12/3, 10:20.');
  });
});

describe('the line below the switch, on a page that stays open', () => {
  beforeEach(() => void letItGo());
  afterEach(standStill);

  it('names the one after it as soon as a reminder has come', async () => {
    server.on(NOW, () => weekly('2027-03-10', '2027-03-17'));
    const tree = await start(PAY);
    await turn(tree, true);
    await setTime(tree, 10, 5);
    expect(standing(tree)).toBe('Next one: today, 10:05.');
    await minutesLater(4);
    expect(standing(tree)).toBe('Next one: today, 10:05.');
    await minutesLater(1);
    expect(standing(tree)).toBe('Next one: Wed 17/3, 10:05.');
  });

  it('does not go back to it at midnight', async () => {
    letItGo(new Date(2027, 2, 10, 23, 50, 20));
    server.on(NOW, () => weekly('2027-03-10', '2027-03-17'));
    const tree = await start(PAY);
    await turn(tree, true);
    await setTime(tree, 23, 58);
    await minutesLater(9);
    const said = new Set<string>();
    // Each look at the clock, until well into the next day.
    for (let look = 0; look < 30; look += 1) {
      await minutesLater(5 / 60);
      said.add(standing(tree));
    }
    expect([...said]).toEqual(['Next one: Wed 17/3, 23:58.']);
  });
});

describe('when the phone does not allow it', () => {
  it('says so, and is planned as soon as it was allowed in the settings of the phone', async () => {
    const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    iphone.owner = 'denied';
    const tree = await start(PAY);
    await turn(tree, true);
    // The builder's wish stays as it is.
    expect(toggle(tree).value).toBe(true);
    expect(standing(tree)).toMatch(/does not let Forey remind you/);
    expect(iphone.moments()).toEqual([]);
    await press(tree, 'remind-phone-settings');
    expect(settings).toHaveBeenCalledTimes(1);
    iphone.status = 'granted';
    await comeBack();
    expect(iphone.moments()).toEqual(['2027-03-12 15:00', '2027-03-19 15:00']);
    expect(standing(tree)).toBe('Next one: Fri 12/3, 15:00.');
  });

  it.each([
    ['any more', () => { iphone.status = 'denied'; }],
    ['to be seen anywhere', () => { iphone.places = { banners: false, lockScreen: false, centre: false }; }],
  ])('%s, none is planned and it says so', async (_, change) => {
    const tree = await start(PAY);
    await turn(tree, true);
    change();
    await comeBack();
    expect(iphone.moments()).toEqual([]);
    expect(standing(tree)).toMatch(/does not let Forey remind you/);
  });

  it('because it was never asked, it can be asked from here', async () => {
    await turn(await start(PAY), true);
    // The same account on a new phone, with what the old one had kept.
    iphone.reset();
    const tree = await restart(PAY);
    expect(standing(tree)).toMatch(/has not allowed Forey to remind you yet/);
    await press(tree, 'remind-allow');
    await settle();
    expect(iphone.moments()).toEqual(['2027-03-12 15:00', '2027-03-19 15:00']);
  });

  it('take one, the page does not say that there is one', async () => {
    const tree = await start(PAY);
    iphone.refuses = true;
    await turn(tree, true);
    expect(standing(tree)).toMatch(/did not take the reminder/);
    iphone.refuses = false;
    await turn(tree, false);
    await turn(tree, true);
    expect(standing(tree)).toBe('Next one: Fri 12/3, 15:00.');
  });
});

describe('it is taken away', () => {
  let tree: ReactTestRenderer;
  beforeEach(async () => {
    server.on(NOW, () => weekly('2027-03-10', '2027-03-17'));
    tree = await start(PAY);
    await turn(tree, true);
    expect(iphone.moments()).toEqual(['2027-03-10 15:00', '2027-03-17 15:00']);
  });

  it('by the switch', async () => {
    await turn(tree, false);
    expect(iphone.moments()).toEqual([]);
    expect(standing(tree)).toBe('');
  });

  it('for today, once everybody on the list of today is paid', async () => {
    server.on(NOW, () => weekly('2027-03-17'));
    await readAgain();
    await settle();
    expect(iphone.moments()).toEqual(['2027-03-17 15:00']);
  });

  it('when pay day is switched off', async () => {
    server.on(NOW, () => NEVER_SET_UP);
    await readAgain();
    await settle();
    expect(iphone.moments()).toEqual([]);
    expect(shown(tree, 'remind-switch')).toHaveLength(0);
  });

  it('when the server says no', async () => {
    server.on(NOW, () => Promise.reject(httpError(403, 'admins only')));
    await readAgain();
    await settle();
    expect(iphone.moments()).toEqual([]);
  });

  it('when the account is not the builder any more', async () => {
    server.on('GET /auth/me', () => ({ ...WORKER, user_id: ADMIN.user_id }));
    await readAgain();
    await settle();
    expect(iphone.moments()).toEqual([]);
  });
});

describe('without a signal', () => {
  beforeEach(async () => {
    await turn(await start(PAY), true);
  });

  it('what the phone holds stays as it is, also when the app starts', async () => {
    server.on(NOW, NO_SIGNAL);
    server.on(OPEN, NO_SIGNAL);
    server.on('GET /auth/me', NO_SIGNAL);
    await restart(PAY);
    expect(iphone.moments()).toEqual(['2027-03-12 15:00', '2027-03-19 15:00']);
  });

  it('the time can still be changed, from the list that was read last', async () => {
    const tree = await restart(PAY);
    server.on(NOW, NO_SIGNAL);
    await readAgain();
    await setTime(tree, 12, 0);
    expect(iphone.moments()).toEqual(['2027-03-12 12:00', '2027-03-19 12:00']);
  });
});

it('goes back to off when the phone could not keep the choice', async () => {
  const tree = await start(PAY);
  jest.spyOn(AsyncStorage, 'setItem').mockRejectedValue(new Error('storage full'));
  await turn(tree, true);
  expect(toggle(tree).value).toBe(false);
  expect(iphone.moments()).toEqual([]);
});

it('leaves the phone alone while its own storage cannot be read', async () => {
  await turn(await start(PAY), true);
  jest.spyOn(AsyncStorage, 'getItem').mockRejectedValue(new Error('no storage'));
  const tree = await restart(PAY);
  expect(shown(tree, 'remind-switch')).toHaveLength(0);
  expect(iphone.moments()).toEqual(['2027-03-12 15:00', '2027-03-19 15:00']);
});

describe('for client payments', () => {
  const frame = payment('p1', { asked_on: day(-7), due_on: '2027-03-14' });
  const fixing = payment('p2', { expected_on: '2027-03-20' });

  it('has a switch of its own below the list, and is at nine', async () => {
    server.on(OPEN, () => open(frame, fixing));
    const tree = await start(CLIENTS);
    expect(toggle(tree).value).toBe(false);
    await turn(tree, true);
    expect(iphone.says()).toEqual([
      '2027-03-15 09:00 Client payments: 1 overdue / Open Forey to see which',
      '2027-03-20 09:00 Client payments: 1 overdue · can you ask for 1 yet? / Open Forey to see which',
    ]);
    expect(standing(tree)).toBe('Next one: Mon 15/3, 09:00.');
  });

  it('goes with the payment that was received', async () => {
    server.on(OPEN, () => open(frame, fixing));
    const tree = await start(CLIENTS);
    await turn(tree, true);
    server.on(OPEN, () => open(fixing));
    await readAgain();
    await settle();
    expect(iphone.moments()).toEqual(['2027-03-20 09:00']);
  });

  it('says that none is planned, while there is none', async () => {
    const tree = await start(CLIENTS);
    await turn(tree, true);
    expect(standing(tree)).toBe('No reminder is planned right now.');
  });

  it('expected today, after the time: says so too, and a later time plans it', async () => {
    server.on(OPEN, () => open(payment('p3', { expected_on: day(0) })));
    const tree = await start(CLIENTS);
    await turn(tree, true);
    expect(iphone.moments()).toEqual([]);
    expect(standing(tree)).toBe('No reminder is planned right now.');
    await setTime(tree, 10, 1);
    expect(iphone.moments()).toEqual(['2027-03-10 10:01']);
    expect(standing(tree)).toBe('Next one: today, 10:01.');
  });

  it('does not touch the one for pay day', async () => {
    server.on(OPEN, () => open(fixing));
    await turn(await start(PAY), true);
    const tree = await restart(CLIENTS);
    await turn(tree, true);
    expect(iphone.moments('clientPayments')).toEqual(['2027-03-20 09:00']);
    expect(standing(tree)).toBe('Next one: Sat 20/3, 09:00.');
    // Pay day was not read since the app started, so its reminders stay.
    expect(iphone.moments('payDay')).toEqual(['2027-03-12 15:00', '2027-03-19 15:00']);
    await turn(tree, false);
    expect(iphone.moments()).toEqual(['2027-03-12 15:00', '2027-03-19 15:00']);
  });
});

describe('signing out', () => {
  it('leaves none on the phone, and signing in again brings them back', async () => {
    await turn(await start(PAY), true);
    iphone.onLockScreen = ['payDay:2027-03-05T15:00'];
    unmountAll();
    act(() => useAuthStore.setState({ accessToken: null, userId: null }));
    resetSessionState();
    await settle();
    expect(iphone.moments()).toEqual([]);
    expect(iphone.onLockScreen).toEqual([]);

    signIn(ADMIN);
    freshCache();
    await start(PAY);
    expect(iphone.moments()).toEqual(['2027-03-12 15:00', '2027-03-19 15:00']);
  });
});

describe('a tap on it', () => {
  it('opens the page it is about', async () => {
    moves.arrive('(tabs)', 'home');
    await start(null);
    await act(async () => iphone.tap('clientPayments:2027-03-15T09:00'));
    expect(moves.navigate.mock.calls).toEqual([['/client-payments']]);
    await act(async () => iphone.tap('payDay:2027-03-12T15:00'));
    expect(moves.navigate).toHaveBeenLastCalledWith('/pay-day');
  });

  it('that starts the app waits until it has arrived on Home', async () => {
    iphone.tap('payDay:2027-03-12T15:00');
    await start(null);
    await act(async () => moves.arrive('(auth)', 'login'));
    expect(moves.navigate).not.toHaveBeenCalled();
    await act(async () => moves.arrive('(tabs)', 'home'));
    expect(moves.navigate.mock.calls).toEqual([['/pay-day']]);
    // Once: it does not come up again with the next start.
    await restart(null);
    expect(moves.navigate).toHaveBeenCalledTimes(1);
  });
});

it('asks the server for nothing but who is signed in', async () => {
  await turn(await start(PAY), true);
  await restart(null);
  server.reset();
  signIn(ADMIN);
  await readAgain();
  await comeBack();
  expect(server.sentTo(NOW)).toEqual([]);
  expect(server.sentTo(OPEN)).toEqual([]);
});
