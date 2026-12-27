/**
 * The lists of tasks and of potential variations load 20 rows at a time.
 * Without signal they used to ask for the next ones without end: the spinner
 * at the end comes and goes with every try, and each time the end of the list
 * counts as reached again. "My site log" has its own tests for this
 * (ownEntries.test.tsx).
 *
 * The real screens, request functions, query cache and words; only the server
 * is the test's. Lives under src/ because a file under app/ is a route.
 */
import { act, type ReactTestRenderer } from 'react-test-renderer';
import React from 'react';
import { ActivityIndicator, FlatList } from 'react-native';
import type { QueryClient } from '@tanstack/react-query';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({ jobId: 'job-1' }),
}));
jest.mock('react-native-safe-area-context', () => {
  const actual = jest.requireActual('react-native-safe-area-context');
  return { ...actual, SafeAreaView: ({ children }: { children: unknown }) => children };
});
jest.mock('../../api/client', () => require('./support/fakeServer'));

import type { PvOut } from '../../api/potentialVariations';
import type { TaskOut } from '../../api/tasks';
import { initI18n, setLanguage } from '../../i18n';
import PotentialVariationsList from '../../../app/potential-variations/index';
import TasksList from '../../../app/tasks/index';
import { held, noSignal, server } from './support/fakeServer';
import { phoneWith } from './support/phone';
import {
  WORKER,
  flush,
  freshCache,
  linesIn,
  press,
  render,
  shown,
  signIn,
  unmountAll,
} from './support/screens';

const BY = { user_id: WORKER.user_id, full_name: WORKER.full_name };
const MADE = {
  origin: 'manual' as const,
  job: null,
  created_by: BY,
  source: { site_log_event_id: 'e1', revision_no: 1, readable: true, job_id: null },
  created_at: '2026-12-22T00:00:00Z',
  updated_at: '2026-12-22T00:00:00Z',
};

const task = (id: string, title: string): TaskOut => ({
  ...MADE,
  task_id: id,
  title,
  status: 'to_do',
  due_date: null,
  assignee: null,
  permissions: {
    change_status: true,
    edit: true,
    change_assignee: true,
    assign_others: false,
    set_job: false,
    change_job: false,
  },
});

const flag = (id: string, title: string): PvOut => ({
  ...MADE,
  potential_variation_id: id,
  title,
  review_state: 'to_check',
  ended_reason: null,
  decision_note: null,
  decided_by: null,
  decided_at: null,
  permissions: { decide: false, read_note: false, set_job: false, change_job: false },
});

let client: QueryClient;

beforeAll(async () => {
  await initI18n();
});

beforeEach(async () => {
  server.reset();
  client = freshCache();
  await setLanguage('en');
  signIn(WORKER);
  server.on('GET /jobs', () => []);
});

afterEach(unmountAll);

describe.each([
  {
    list: 'tasks',
    Screen: TasksList,
    route: 'GET /tasks',
    row: task,
    first: 'tasks-filter:all',
    filters: ['tasks-filter:to_do', 'tasks-filter-mine'],
    moreFailed: 'tasks-more-failed',
  },
  {
    list: 'potential-variations',
    Screen: PotentialVariationsList,
    route: 'GET /potential-variations',
    row: flag,
    first: 'pv-filter:to_check',
    filters: ['pv-filter:all', 'pv-list-clear-job'],
    moreFailed: 'pv-more-failed',
  },
])('$list, at the end of the list', ({ list, Screen, route, row, first, filters, moreFailed }) => {
  let titles: string[];
  /** The part of the list that was asked for, as the server has it now. */
  const rows = (sent: Record<string, unknown>) =>
    titles
      .map((title, i) => row(`r${i}`, title))
      .slice(Number(sent.offset), Number(sent.offset) + Number(sent.limit));

  const offsets = () => server.sentTo(route).map((sent) => sent.offset);
  const onScreen = (tree: ReactTestRenderer) =>
    (tree.root.findByType(FlatList).props.data as { title: string }[]).map((r) => r.title);
  const reachEnd = async (tree: ReactTestRenderer) => {
    await act(async () => {
      tree.root.findByType(FlatList).props.onEndReached();
    });
    await flush();
  };
  /** As a change on another page does it. */
  const readAgain = async () => {
    await act(async () => {
      void client.invalidateQueries({ queryKey: [list] });
    });
    await flush();
  };

  /** Fifty rows, twenty of them on the screen; the first is changed then. */
  async function changed(): Promise<ReactTestRenderer> {
    titles = Array.from({ length: 50 }, (_, i) => `Row ${i}`);
    server.on(route, rows);
    const tree = await render(<Screen />);
    expect(onScreen(tree)).toHaveLength(20);
    titles = ['Row 0, changed', ...titles.slice(1)];
    return tree;
  }

  it('after a failure it does not ask again by itself, and says that there is more', async () => {
    const tree = await changed();
    server.on(route, () => Promise.reject(noSignal()));
    // The spinner has come and gone each time: the end is reached again.
    for (let i = 0; i < 5; i += 1) await reachEnd(tree);
    expect(offsets()).toEqual([0, 20]);
    expect(linesIn(tree, moreFailed)).toEqual(['Could not load more. Try again.', 'Load more']);

    await press(tree, `${moreFailed}-refresh`);
    expect(offsets()).toEqual([0, 20, 20]);

    server.on(route, rows);
    await press(tree, `${moreFailed}-refresh`);
    expect(onScreen(tree)).toHaveLength(40);
    expect(shown(tree, moreFailed)).toHaveLength(0);
    // From here on by itself again.
    await reachEnd(tree);
    expect(onScreen(tree)).toHaveLength(50);
    expect(offsets()).toEqual([0, 20, 20, 20, 40]);
  });

  it('on a phone without a signal it asks once, although the list finds its end each time', async () => {
    const tree = await changed();
    const phone = phoneWith(tree, moreFailed);
    await phone.start();
    let fail = () => undefined as void;
    server.on(route, () => {
      const request = held();
      fail = () => request.fail(noSignal());
      return request.answer;
    });
    await phone.toTheEnd();
    for (let i = 0; i < 5; i += 1) {
      fail();
      await phone.settle();
    }
    expect(offsets()).toEqual([0, 20]);
  });

  it('waits for a re-read that is under way: the old rows must not stay', async () => {
    const tree = await changed();
    const again = held<unknown>();
    server.on(route, () => again.answer);
    await readAgain();
    await reachEnd(tree);
    // Not the end of the list, although nothing has been asked for yet.
    expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(1);
    server.on(route, rows);
    again.give(rows({ offset: 0, limit: 20 }));
    await flush();
    expect(onScreen(tree)).toHaveLength(40);
    expect(onScreen(tree)[0]).toBe('Row 0, changed');
    expect(offsets()).toEqual([0, 0, 20]);
  });

  it('after a failed re-read it loads more when asked, and reads what is there again before', async () => {
    const tree = await changed();
    server.on(route, () => Promise.reject(noSignal()));
    await readAgain();
    await reachEnd(tree);
    expect(offsets()).toEqual([0, 0]);
    await press(tree, `${moreFailed}-refresh`);
    expect(offsets()).toEqual([0, 0, 0]);

    const again = held<unknown>();
    server.on(route, () => again.answer);
    await press(tree, `${moreFailed}-refresh`);
    expect(shown(tree, moreFailed)).toHaveLength(0);
    expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(1);
    server.on(route, rows);
    again.give(rows({ offset: 0, limit: 20 }));
    await flush();
    expect(onScreen(tree)).toHaveLength(40);
    expect(onScreen(tree)[0]).toBe('Row 0, changed');
    expect(offsets()).toEqual([0, 0, 0, 0, 20]);
  });

  it('the button is locked while the list is being read again anyway', async () => {
    const tree = await changed();
    server.on(route, () => Promise.reject(noSignal()));
    await reachEnd(tree);
    const locked = () => shown(tree, `${moreFailed}-refresh`)[0].props.disabled;
    expect(locked()).toBe(false);
    server.on(route, () => held().answer);
    await readAgain();
    expect(locked()).toBe(true);
  });

  it.each(filters)('a wish for more is not for the list that %s shows', async (filter) => {
    const tree = await changed();
    server.on(route, () => held().answer);
    await readAgain();
    await reachEnd(tree);
    server.on(route, rows);
    await press(tree, filter);
    expect(onScreen(tree)).toHaveLength(20);
    expect(offsets()).toEqual([0, 0, 0]);
  });

  it('but that list finds its own end, also when it is just as long', async () => {
    const tree = await changed();
    await press(tree, filters[0]);
    server.on(route, () => held().answer);
    await press(tree, first);
    const phone = phoneWith(tree, moreFailed);
    await phone.start();
    await phone.toTheEnd();
    expect(onScreen(tree)).toHaveLength(20);
    server.on(route, rows);
    await press(tree, filters[0]);
    await phone.settle();
    expect(onScreen(tree)).toHaveLength(40);
  });

  it('asks for one part, also when the end counts as reached again while it comes', async () => {
    const tree = await changed();
    const next = held<unknown>();
    server.on(route, () => next.answer);
    const { onEndReached } = tree.root.findByType(FlatList).props;
    await act(async () => onEndReached());
    await act(async () => onEndReached());
    expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(1);
    server.on(route, rows);
    next.give(rows({ offset: 20, limit: 20 }));
    await flush();
    expect(offsets()).toEqual([0, 20]);
    expect(onScreen(tree)).toHaveLength(40);
    expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(0);
  });

  it('with every row there it rests, and a failed re-read does not speak of more', async () => {
    titles = ['Row 0'];
    server.on(route, rows);
    const tree = await render(<Screen />);
    const stirred = jest.fn();
    client.getQueryCache().subscribe(stirred);
    await reachEnd(tree);
    expect(stirred).not.toHaveBeenCalled();

    server.on(route, () => Promise.reject(noSignal()));
    await readAgain();
    expect(onScreen(tree)).toEqual(['Row 0']);
    expect(shown(tree, moreFailed)).toHaveLength(0);
  });
});
