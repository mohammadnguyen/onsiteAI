/**
 * Where pay day is met on the way (DEC-PAYDAY-001): the line on Home, the
 * link on the Labour tab, the row in Settings. For the builder only. And the
 * list is read again when what it is made of changes elsewhere in the app.
 *
 * The real screens, request functions, query cache and words; only the server
 * is the test's. Lives under src/ because a file under app/ is a route.
 */
import { act, type ReactTestRenderer } from 'react-test-renderer';
import React from 'react';

jest.mock('expo-router', () => require('../../money/__tests__/moves').expoRouter);
jest.mock('react-native-safe-area-context', () => {
  const actual = jest.requireActual('react-native-safe-area-context');
  return { ...actual, SafeAreaView: ({ children }: { children: unknown }) => children };
});
jest.mock('../../api/client', () => require('../../siteLog/__tests__/support/fakeServer'));
// Parts of the screens with their own requests, none of them about this.
jest.mock('../../components/home/ReviewCardStack', () => ({ ReviewCardStack: () => null }));
jest.mock('../../components/home/TodayAttendance', () => ({ TodayAttendance: () => null }));
jest.mock('../../components/NewJobModal', () => ({ NewJobModal: () => null }));
jest.mock('../../potentialVariations/HomePvCard', () => ({ HomePvCard: () => null }));
jest.mock('../../clientPayments/HomePaymentsCard', () => ({ HomePaymentsCard: () => null }));
jest.mock('../../components/labour/RecordsView', () => ({ RecordsView: () => null }));
jest.mock('../../components/labour/WorkersView', () => ({ WorkersView: () => null }));
jest.mock('../../components/labour/SummaryView', () => ({ SummaryView: () => null }));

import {
  useDeleteLabourEntry,
  useSaveAttendance,
  useUpdateWorker,
} from '../../api/hooks/useLabour';
import { useUpdateOrgSettings } from '../../api/hooks/useOrgSettings';
import { initI18n, setLanguage } from '../../i18n';
import { moves } from '../../money/__tests__/moves';
import { day, pullDown } from '../../money/__tests__/support';
import { httpError, noSignal, server } from '../../siteLog/__tests__/support/fakeServer';
import {
  ADMIN,
  WORKER,
  flush,
  freshCache,
  job,
  linesIn,
  press,
  render,
  shown,
  signIn,
  unmountAll,
} from '../../siteLog/__tests__/support/screens';
import { formatNamedDay } from '../../util/dates';
import HomeScreen from '../../../app/(tabs)/home';
import LabourScreen from '../../../app/(tabs)/labour';
import SettingsScreen from '../../../app/settings';
import { HomePayDayCard } from '../HomePayDayCard';
import { ANN, BEN, NEVER_SET_UP, NOW, line, paid, payDay, payList, record } from './support';

const NO_SIGNAL = () => Promise.reject(noSignal());

beforeAll(async () => {
  await initI18n();
});

beforeEach(async () => {
  moves.reset();
  server.reset();
  freshCache();
  await setLanguage('en');
  signIn(ADMIN);
  server.on('GET /jobs', () => [job('job-1', 'Smith House')]);
  server.on('GET /workers', () => []);
  server.on('GET /labour-entries', () => []);
});

afterEach(unmountAll);

const ANNS = line(ANN, [record(-9)]);
const BENS = line(BEN, [record(-9)]);

describe('the line on Home', () => {
  const said = (tree: ReactTestRenderer) => linesIn(tree, 'home-pay-day')[0];

  it('says on pay day how many are to go, and opens the list', async () => {
    server.on(NOW, () => payDay(payList(0, [ANNS, BENS])));
    const tree = await render(<HomeScreen />);
    expect(said(tree)).toBe('Pay day: today, 2 people to go');
    await press(tree, 'home-pay-day');
    expect(moves.navigate).toHaveBeenCalledWith('/pay-day');
    await act(async () => setLanguage('zh'));
    expect(said(tree)).toBe('发工资：就是今天，还有 2 个人');
  });

  it('stays until nobody on the list is open', async () => {
    server.on(NOW, () => payDay(payList(-2, [ANNS], [paid('p1', BEN)])));
    const tree = await render(<HomeScreen />);
    const named = (language: string) => formatNamedDay(day(-2), day(0), language);
    expect(said(tree)).toBe(`Pay day: 1 person still on the list of ${named('en')}`);
    await act(async () => setLanguage('zh'));
    expect(said(tree)).toBe(`发工资：${named('zh')} 的名单上还有 1 个人`);

    server.on(NOW, () => payDay(payList(5, [])));
    await pullDown(tree);
    expect(shown(tree, 'home-pay-day')).toHaveLength(0);
  });

  it.each([
    ['the pay day has not come', payDay(payList(1, [ANNS]))],
    ['everybody was paid before the day', payDay(payList(0, [], [paid('p1', ANN)]))],
    ['pay day is off', payDay(null)],
    ['it was never set up', NEVER_SET_UP],
  ])('is not there while %s', async (_, now) => {
    server.on(NOW, () => now);
    const tree = await render(<HomeScreen />);
    expect(server.sentTo(NOW)).toHaveLength(1);
    expect(shown(tree, 'home-pay-day')).toHaveLength(0);
  });

  it('says so when the list could not be read, or not again', async () => {
    server.on(NOW, NO_SIGNAL);
    const tree = await render(<HomeScreen />);
    expect(said(tree)).toBe('Pay day: could not be refreshed');
    server.on(NOW, () => payDay(payList(0, [ANNS])));
    await pullDown(tree);
    expect(said(tree)).toBe('Pay day: today, 1 person to go');
    server.on(NOW, NO_SIGNAL);
    await pullDown(tree);
    expect(said(tree)).toBe('Pay day: today, 1 person to go · could not be refreshed');
  });

  it('is no worry to who does not use it, with or without signal', async () => {
    server.on(NOW, () => NEVER_SET_UP);
    const tree = await render(<HomeScreen />);
    server.on(NOW, NO_SIGNAL);
    await pullDown(tree);
    expect(shown(tree, 'home-pay-day')).toHaveLength(0);
  });

  it('is not there on a server that does not have it', async () => {
    server.on(NOW, () => Promise.reject(httpError(404, 'Not Found')));
    const tree = await render(<HomeScreen />);
    expect(shown(tree, 'home-pay-day')).toHaveLength(0);
  });
});

it('the Labour tab and the settings lead to it', async () => {
  const labour = await render(<LabourScreen />);
  expect(linesIn(labour, 'labour-pay-day')).toEqual(['Pay day ›']);
  await press(labour, 'labour-pay-day');
  expect(moves.navigate).toHaveBeenCalledWith('/pay-day');
  await press(await render(<SettingsScreen />), 'settings-pay-day-entry');
  expect(moves.push).toHaveBeenCalledWith('/pay-day');
  // Nothing is read for it there.
  expect(server.sentTo(NOW)).toEqual([]);
});

it('a worker finds no way in, and nothing about it is asked for', async () => {
  signIn(WORKER);
  server.on(NOW, () => payDay(payList(0, [ANNS])));
  const home = await render(<HomeScreen />);
  expect(shown(home, 'home-pay-day')).toHaveLength(0);
  expect(shown(await render(<LabourScreen />), 'labour-pay-day')).toHaveLength(0);
  expect(shown(await render(<SettingsScreen />), 'settings-pay-day-entry')).toHaveLength(0);
  expect(server.sentTo(NOW)).toEqual([]);
});

describe('the list on Home is read again', () => {
  const useChanges = () => ({
    attendance: useSaveAttendance(),
    removal: useDeleteLabourEntry(),
    worker: useUpdateWorker(),
    dayHours: useUpdateOrgSettings(),
  });
  let changes: ReturnType<typeof useChanges>;
  function Elsewhere() {
    changes = useChanges();
    return null;
  }

  it.each([
    [
      'attendance is recorded',
      'POST /labour-entries/batch',
      () =>
        changes.attendance.mutateAsync({
          jobId: 'job-1',
          date: day(-1),
          deletes: [],
          batch: [{ worker_id: 'w1', day_fraction: 1 }],
        }),
    ],
    [
      'attendance is deleted',
      'DELETE /labour-entries/e1',
      () => changes.removal.mutateAsync({ entryId: 'e1' }),
    ],
    [
      'a worker is changed',
      'PATCH /workers/w1',
      () => changes.worker.mutateAsync({ workerId: 'w1', patch: { display_name: 'Anna' } }),
    ],
    [
      'the hours of a day are changed',
      'PATCH /org-settings',
      () => changes.dayHours.mutateAsync({ default_day_hours: '8.00' }),
    ],
  ])('once %s', async (_, route, change) => {
    server.on(route, () => []);
    server.on(NOW, () => payDay(payList(0, [ANNS])));
    const tree = await render(
      <>
        <HomePayDayCard />
        <Elsewhere />
      </>,
    );
    expect(linesIn(tree, 'home-pay-day')).toEqual(['Pay day: today, 1 person to go', '›']);
    server.on(NOW, () => payDay(payList(0, [ANNS, BENS])));
    await act(async () => {
      await change();
    });
    await flush();
    expect(linesIn(tree, 'home-pay-day')[0]).toBe('Pay day: today, 2 people to go');
  });
});
