/**
 * Where client payments are met on the way (DEC-CLIENT-PAY-001): the line on
 * Home, the row on the Jobs list, the card on the Job's page. For the builder
 * only, and a Job that has payments is not offered for deletion.
 *
 * The real screens, request functions, query cache and words; only the server
 * is the test's. Lives under src/ because a file under app/ is a route.
 */
import { act, type ReactTestRenderer } from 'react-test-renderer';
import React from 'react';
import { ScrollView } from 'react-native';

const mockRouter = {
  push: jest.fn(),
  navigate: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(),
  canGoBack: () => true,
};
jest.mock('expo-router', () => ({
  get router() {
    return mockRouter;
  },
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({ id: 'job-1' }),
  useFocusEffect: () => undefined,
}));
jest.mock('react-native-safe-area-context', () => {
  const actual = jest.requireActual('react-native-safe-area-context');
  return { ...actual, SafeAreaView: ({ children }: { children: unknown }) => children };
});
jest.mock('../../api/client', () => require('../../siteLog/__tests__/support/fakeServer'));
// Parts of the three screens with their own requests, none of them about this.
jest.mock('../../components/home/ReviewCardStack', () => ({ ReviewCardStack: () => null }));
jest.mock('../../components/home/TodayAttendance', () => ({ TodayAttendance: () => null }));
jest.mock('../../components/NewJobModal', () => ({ NewJobModal: () => null }));
jest.mock('../../components/RecentCapturesList', () => ({ RecentCapturesList: () => null }));
jest.mock('../../potentialVariations/HomePvCard', () => ({ HomePvCard: () => null }));
jest.mock('../../potentialVariations/JobPvRow', () => ({ JobPvRow: () => null }));

import { initI18n, setLanguage } from '../../i18n';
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
import HomeScreen from '../../../app/(tabs)/home';
import JobsScreen from '../../../app/(tabs)/jobs';
import JobScreen from '../../../app/jobs/[id]/index';
import { withSums } from '../queries';
import { day, payment, receipt } from './support';

const OPEN = 'GET /client-payments';
const LIST = 'GET /jobs/job-1/client-payments';
const NO_SIGNAL = () => Promise.reject(noSignal());

beforeAll(async () => {
  await initI18n();
});

beforeEach(async () => {
  jest.clearAllMocks();
  server.reset();
  freshCache();
  await setLanguage('en');
  signIn(ADMIN);
  server.on('GET /jobs', () => [job('job-1', 'Smith House')]);
});

afterEach(unmountAll);

async function pullDown(tree: ReactTestRenderer): Promise<void> {
  await act(async () => {
    tree.root.findAllByType(ScrollView)[0].props.refreshControl.props.onRefresh();
  });
  await flush();
}

const OVERDUE = payment('p1', { asked_on: day(-17), due_on: day(-9) });
const QUESTION = payment('p2', { expected_on: day(0) });
const QUIET = [
  payment('p3', { asked_on: day(-1), due_on: day(0) }),
  payment('p4', { expected_on: day(1) }),
  payment('p5'),
];
const open = (...payments: unknown[]) => () => ({ payments, jobs_without_payments: [] });

describe('the line on Home', () => {
  const line = (tree: ReactTestRenderer) => linesIn(tree, 'home-payments')[0];

  it('counts what is overdue apart from what might be asked for, and opens the list', async () => {
    server.on(OPEN, open(OVERDUE, QUESTION, payment('p6', { expected_on: day(-3) }), ...QUIET));
    const tree = await render(<HomeScreen />);
    expect(line(tree)).toBe('Client payments: 1 overdue · can you ask for 2 yet?');
    await press(tree, 'home-payments');
    expect(mockRouter.navigate).toHaveBeenCalledWith('/client-payments');

    await act(async () => setLanguage('zh'));
    expect(line(tree)).toBe('收款：1 笔过期 · 2 笔可以要了吗？');
  });

  it('is not there while neither is the case', async () => {
    server.on(OPEN, open(...QUIET));
    const tree = await render(<HomeScreen />);
    expect(shown(tree, 'home-payments')).toHaveLength(0);
  });

  it('says so when they could not be read, or not again', async () => {
    server.on(OPEN, NO_SIGNAL);
    const tree = await render(<HomeScreen />);
    expect(line(tree)).toBe('Client payments: could not be refreshed');
    server.on(OPEN, open(OVERDUE));
    await pullDown(tree);
    expect(line(tree)).toBe('Client payments: 1 overdue');
    server.on(OPEN, NO_SIGNAL);
    await pullDown(tree);
    expect(line(tree)).toBe('Client payments: 1 overdue · could not be refreshed');
  });

  it('cannot be there while it is not known who is signed in, and Home says so', async () => {
    server.on('GET /auth/me', NO_SIGNAL);
    server.on(OPEN, open(OVERDUE));
    const tree = await render(<HomeScreen />);
    expect(shown(tree, 'home-payments')).toHaveLength(0);
    expect(linesIn(tree, 'home-unread')[0]).toMatch(/^Some of this page could not be read/);

    server.on('GET /auth/me', () => ADMIN);
    await press(tree, 'home-unread-refresh');
    expect(shown(tree, 'home-unread')).toHaveLength(0);
    expect(line(tree)).toBe('Client payments: 1 overdue');
    // Not read again is another matter: it is known who they are.
    server.on('GET /auth/me', NO_SIGNAL);
    await pullDown(tree);
    expect(shown(tree, 'home-unread')).toHaveLength(0);
    expect(line(tree)).toBe('Client payments: 1 overdue');
  });

  it('is not there on a server that does not have them', async () => {
    const tree = await render(<HomeScreen />);
    expect(server.sentTo(OPEN)).toHaveLength(1);
    expect(shown(tree, 'home-payments')).toHaveLength(0);
  });
});

describe('the Job’s page', () => {
  beforeEach(() => {
    server.on('GET /jobs/job-1', () => job('job-1', 'Smith House'));
    server.on('GET /expenses', () => ({ items: [], total: 0 }));
    server.on('GET /jobs/job-1/site-log-events', () => []);
  });

  it('says how far its payments are, and opens them', async () => {
    server.on(LIST, () =>
      withSums([payment('p0', { receipts: [receipt('r1', '27500.00', day(-2))] }), OVERDUE]),
    );
    const tree = await render(<JobScreen />);
    expect(linesIn(tree, 'figure:')).toEqual(['$27,500', '$27,500', '$0']);
    await press(tree, 'job-payments');
    expect(mockRouter.navigate).toHaveBeenCalledWith('/jobs/job-1/payments');
  });

  it('says what they are for while there are none', async () => {
    server.on(LIST, () => withSums([]));
    const tree = await render(<JobScreen />);
    expect(linesIn(tree, 'job-payments-empty')[0]).toMatch(/^Enter the payments from the contract/);
  });

  it.each([
    ['can be deleted', 'there are none', () => withSums([]), 1],
    ['can be deleted', 'the server has none of this', () => Promise.reject(httpError(404)), 1],
    ['cannot be deleted', 'there are some', () => withSums([QUESTION]), 0],
    ['cannot be deleted', 'it is not known', NO_SIGNAL, 0],
  ])('the Job %s while %s', async (_, __, answer, offered) => {
    server.on(LIST, answer);
    const tree = await render(<JobScreen />);
    expect(shown(tree, 'job-archive')).toHaveLength(1);
    expect(shown(tree, 'job-delete')).toHaveLength(offered);
  });

  it('that they could not be read is not "none"', async () => {
    server.on(LIST, NO_SIGNAL);
    const tree = await render(<JobScreen />);
    expect(shown(tree, 'job-payments-unread')).toHaveLength(1);
    expect(shown(tree, 'job-payments-empty')).toHaveLength(0);
  });
});

it('the Jobs list leads to them for the builder', async () => {
  const tree = await render(<JobsScreen />);
  await press(tree, 'jobs-client-payments');
  expect(mockRouter.navigate).toHaveBeenCalledWith('/client-payments');
  // Nothing is read for it here.
  expect(server.sentTo(OPEN)).toEqual([]);
});

it('a worker finds no way in, and nothing about it is asked for', async () => {
  signIn(WORKER);
  server.on(OPEN, open(OVERDUE));
  server.on(LIST, () => withSums([OVERDUE]));
  server.on('GET /jobs/job-1', () => job('job-1', 'Smith House'));
  server.on('GET /jobs/job-1/site-log-events', () => []);
  for (const screen of [<HomeScreen key="1" />, <JobsScreen key="2" />, <JobScreen key="3" />]) {
    const tree = await render(screen);
    expect(shown(tree, 'home-payments')).toHaveLength(0);
    expect(shown(tree, 'jobs-client-payments')).toHaveLength(0);
    expect(shown(tree, 'job-payments')).toHaveLength(0);
  }
  expect(server.sentTo(OPEN)).toEqual([]);
  expect(server.sentTo(LIST)).toEqual([]);
});
