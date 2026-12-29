/**
 * The builder finds the entries that have no job (PRODUCT.md, "Entries without
 * a Job"): a line on "My site log" says how many there are, the page behind it
 * lists them, and one that is put on a job leaves both.
 *
 * The real screens, request functions, query cache and words; only the server
 * is the test's. Lives under src/ because a file under app/ is a route.
 */
import { act, type ReactTestRenderer } from 'react-test-renderer';
import React from 'react';
import { ActivityIndicator, FlatList } from 'react-native';
import { useQuery, type QueryClient } from '@tanstack/react-query';

const mockNavigate = jest.fn();
jest.mock('expo-router', () => ({
  router: {
    navigate: (...a: unknown[]) => mockNavigate(...a),
    push: jest.fn(),
    back: jest.fn(),
    canGoBack: () => true,
  },
}));
jest.mock('react-native-safe-area-context', () => {
  const actual = jest.requireActual('react-native-safe-area-context');
  return { ...actual, SafeAreaView: ({ children }: { children: unknown }) => children };
});
jest.mock('expo-audio', () => ({ useAudioPlayer: () => ({}) }));
jest.mock('expo-sharing', () => ({}));
jest.mock('expo-file-system/legacy', () => require('./support/memfs'));
jest.mock('../../api/client', () => require('./support/fakeServer'));

import { getEvent, type AuthoredEntry } from '../../api/siteLog';
import { initI18n, setLanguage } from '../../i18n';
import MySiteLogRecords from '../../../app/site-log/index';
import EntriesWithoutJob from '../../../app/site-log/no-job';
import { EntryJobSection } from '../EntryJobSection';
import { refreshEntryLists } from '../entryLists';
import { held, noSignal, server } from './support/fakeServer';
import {
  ADMIN,
  OTHER,
  WORKER,
  at,
  entry,
  flush,
  freshCache,
  idsOf,
  job,
  linesIn,
  linesOf,
  press,
  render,
  shown,
  signIn,
  unmountAll,
  unnamed,
} from './support/screens';

const MINE = 'GET /site-log-events/mine';
const WITHOUT_JOB = 'GET /site-log-events/unassigned';

let client: QueryClient;
let waiting: AuthoredEntry[];

/** `count` entries without a job, the newest first. */
const some = (count: number) =>
  Array.from({ length: count }, (_, i) => entry(`n${i}`, { job: null }));

beforeAll(async () => {
  await initI18n();
});

beforeEach(async () => {
  jest.clearAllMocks();
  server.reset();
  client = freshCache();
  await setLanguage('en');
  signIn(ADMIN);
  server.on('GET /jobs', () => [job('job-1', 'Smith House')]);
  server.on(MINE, () => []);
  waiting = some(3);
  server.on(WITHOUT_JOB, part);
});

/** The part of the list that was asked for, as the server has it now. */
function part(sent: Record<string, unknown>) {
  const from = Number(sent.offset);
  return waiting.slice(from, from + Number(sent.limit));
}

afterEach(unmountAll);

const line = (tree: ReactTestRenderer) => linesIn(tree, 'no-job-line');
const rows = (tree: ReactTestRenderer) => idsOf(shown(tree, 'no-job-entry:'));
/** All that the list holds; only the first ten of them are drawn here. */
const listed = (tree: ReactTestRenderer) =>
  (tree.root.findByType(FlatList).props.data as AuthoredEntry[]).map((e) => e.site_log_event_id);

const pullDown = async (tree: ReactTestRenderer) => {
  await act(async () => {
    tree.root.findByType(FlatList).props.onRefresh();
  });
  await flush();
};
const reachEnd = async (tree: ReactTestRenderer) => {
  await act(async () => {
    tree.root.findByType(FlatList).props.onEndReached();
  });
  await flush();
};
const readAgain = async () => {
  refreshEntryLists(client);
  await flush();
};

describe('the line on "My site log"', () => {
  it('says how many there are, and opens the list of them', async () => {
    const tree = await render(<MySiteLogRecords />);
    expect(line(tree)).toEqual(["Everyone's entries without a job", '3 ›']);
    await press(tree, 'no-job-line');
    expect(mockNavigate).toHaveBeenCalledWith('/site-log/no-job');
  });

  it.each([
    ['none', () => [], '0 ›'],
    ['a full part, so there may be more', () => some(20), '20+ ›'],
    ['no answer yet', () => held().answer, '›'],
    ['no signal', () => Promise.reject(noSignal()), '›'],
    ['an older server', () => some(2).map(unnamed), '›'],
  ])('its number with %s', async (_, answer, end) => {
    server.on(WITHOUT_JOB, answer);
    const tree = await render(<MySiteLogRecords />);
    expect(line(tree)[1]).toBe(end);
  });

  it('is read again by pulling down, and has no number after a failed read', async () => {
    const tree = await render(<MySiteLogRecords />);
    server.on(WITHOUT_JOB, () => Promise.reject(noSignal()));
    await pullDown(tree);
    expect(line(tree)[1]).toBe('›');

    waiting = some(2);
    server.on(WITHOUT_JOB, part);
    await pullDown(tree);
    expect(line(tree)[1]).toBe('2 ›');
  });

  it('gets its number back with the list below it', async () => {
    server.on(MINE, () => [entry('m1', { by: ADMIN })]);
    const tree = await render(<MySiteLogRecords />);
    for (const path of [MINE, WITHOUT_JOB]) server.on(path, () => Promise.reject(noSignal()));
    await pullDown(tree);
    expect(line(tree)[1]).toBe('›');
    server.on(MINE, () => [entry('m1', { by: ADMIN })]);
    server.on(WITHOUT_JOB, part);
    await press(tree, 'mine-stale-refresh');
    expect(line(tree)[1]).toBe('3 ›');
  });

  it('comes by pulling down when it was not known who is reading', async () => {
    server.on('GET /auth/me', () => Promise.reject(noSignal()));
    const tree = await render(<MySiteLogRecords />);
    expect(shown(tree, 'no-job-line')).toHaveLength(0);
    signIn(ADMIN);
    await pullDown(tree);
    expect(line(tree)[1]).toBe('3 ›');
  });

  it.each([
    ['somebody who is no admin', () => signIn(WORKER)],
    ['who is reading not being known', () => server.on('GET /auth/me', () => held().answer)],
  ])('is not there for %s, and nothing is asked', async (_, arrange) => {
    arrange();
    const tree = await render(<MySiteLogRecords />);
    await pullDown(tree);
    expect(shown(tree, 'no-job-line')).toHaveLength(0);
    expect(server.sentTo(WITHOUT_JOB)).toEqual([]);
  });
});

describe('the list behind it', () => {
  it('has everybody’s, each with its day, writer, place and files, and opens one', async () => {
    waiting = [
      entry('e1', {
        text: 'Room 2 leaks',
        files: ['image'],
        place: 'Upstairs',
        at: at(22, 12),
        by: OTHER,
        job: null,
      }),
      entry('e2', { text: null, files: ['image', 'image'], at: at(21, 12, '07:05'), job: null }),
      entry('e3', { text: 'Fence is in', at: at(20, 12), by: ADMIN, job: null }),
    ];
    const tree = await render(<EntriesWithoutJob />);
    expect(linesIn(tree, 'no-job-intro')).toEqual([
      'Written by anyone and not on a job yet. Open one to set its job.',
    ]);
    expect(rows(tree)).toEqual(['e1', 'e2', 'e3']);
    expect(linesIn(tree, 'no-job-entry:e1')).toEqual([
      'Room 2 leaks',
      '22/12 15:40 · Oscar Other · Upstairs · 1 photo',
    ]);
    expect(linesIn(tree, 'no-job-entry:e2')).toEqual(['2 photos', '21/12 07:05 · Wendy Worker']);
    expect(linesIn(tree, 'no-job-entry:e3')).toEqual(['Fence is in', '20/12 15:40 · You']);
    await press(tree, 'no-job-entry:e1');
    expect(mockNavigate).toHaveBeenCalledWith('/site-log/e1');
  });

  it('opens with what the line has counted, before it is read again', async () => {
    const mine = await render(<MySiteLogRecords />);
    expect(line(mine)[1]).toBe('3 ›');
    server.on(WITHOUT_JOB, () => held().answer);
    const tree = await render(<EntriesWithoutJob />);
    expect(rows(tree)).toEqual(['n0', 'n1', 'n2']);
  });

  it('reads the same in Chinese', async () => {
    await setLanguage('zh');
    waiting = [entry('e1', { text: '二楼水管漏水', at: at(22, 12), by: OTHER, job: null })];
    const mine = await render(<MySiteLogRecords />);
    expect(line(mine)).toEqual(['所有人未关联项目的记录', '1 ›']);
    const tree = await render(<EntriesWithoutJob />);
    expect(linesOf(tree.root)).toEqual([
      '‹',
      '返回',
      '未关联项目的记录',
      '所有人写的、还没有关联项目的记录。点开一条，就能设置项目。',
      '二楼水管漏水',
      '22/12 15:40 · Oscar Other',
    ]);
  });

  it('says nothing about them before the first answer', async () => {
    server.on(WITHOUT_JOB, () => held().answer);
    const tree = await render(<EntriesWithoutJob />);
    expect(shown(tree, 'no-job-empty')).toHaveLength(0);
    expect(tree.root.findAllByType(ActivityIndicator)).not.toHaveLength(0);
  });

  it('says that there are none, and what an older server is to it', async () => {
    waiting = [];
    const none = await render(<EntriesWithoutJob />);
    expect(linesIn(none, 'no-job-empty')).toEqual(['There are no entries without a job.']);

    unmountAll();
    client = freshCache();
    server.on(WITHOUT_JOB, () => [
      entry('e1', { job: null }),
      unnamed(entry('e2', { text: 'By whom?', job: null })),
    ]);
    const older = await render(<EntriesWithoutJob />);
    expect(linesIn(older, 'no-job-unsupported')).toEqual(['They cannot be shown yet.']);
    expect(shown(older, 'no-job-empty')).toHaveLength(0);
    expect(linesOf(older.root)).not.toContain('By whom?');
  });

  it('entries that could not be read are not "none", and can be asked for again', async () => {
    server.on(WITHOUT_JOB, () => Promise.reject(noSignal()));
    const tree = await render(<EntriesWithoutJob />);
    expect(linesIn(tree, 'no-job-failed')).toEqual([
      'Could not load the site log. Check your connection and try again.',
      'Retry',
    ]);
    expect(shown(tree, 'no-job-empty')).toHaveLength(0);
    server.on(WITHOUT_JOB, part);
    await press(tree, 'no-job-failed-refresh');
    expect(rows(tree)).toEqual(['n0', 'n1', 'n2']);
    expect(shown(tree, 'no-job-failed')).toHaveLength(0);
  });

  it('keeps what it has when a later read fails, and says it may be out of date', async () => {
    const tree = await render(<EntriesWithoutJob />);
    server.on(WITHOUT_JOB, () => Promise.reject(noSignal()));
    await readAgain();
    expect(rows(tree)).toEqual(['n0', 'n1', 'n2']);
    expect(linesIn(tree, 'no-job-stale')[0]).toMatch(/may be out of date/);
    server.on(WITHOUT_JOB, part);
    await pullDown(tree);
    expect(shown(tree, 'no-job-stale')).toHaveLength(0);
  });

  it('tells somebody who is no admin that these are only their own', async () => {
    signIn(WORKER);
    waiting = [entry('e1', { by: WORKER, at: at(22, 12), job: null })];
    const tree = await render(<EntriesWithoutJob />);
    expect(linesIn(tree, 'no-job-intro')).toEqual(['Only the entries you wrote are shown.']);
    expect(linesIn(tree, 'no-job-entry:e1')[1]).toBe('22/12 15:40 · You');
    // Somebody else may well have one.
    waiting = [];
    await readAgain();
    expect(linesIn(tree, 'no-job-empty')).toEqual(['No entries to show.']);
  });

  it('claims neither while it does not know who is reading', async () => {
    server.on('GET /auth/me', () => Promise.reject(noSignal()));
    waiting = [];
    const tree = await render(<EntriesWithoutJob />);
    expect(shown(tree, 'no-job-intro')).toHaveLength(0);
    expect(linesIn(tree, 'no-job-empty')).toEqual(['No entries to show.']);
  });

  it('loads the next twenty at its end; one pushed down by a new entry is there once', async () => {
    waiting = some(30);
    const tree = await render(<EntriesWithoutJob />);
    expect(listed(tree)).toHaveLength(20);
    waiting = [entry('new', { job: null }), ...waiting];
    await reachEnd(tree);
    expect(server.sentTo(WITHOUT_JOB)).toEqual([
      { offset: 0, limit: 20 },
      { offset: 20, limit: 20 },
    ]);
    expect(listed(tree)).toEqual(some(30).map((e) => e.site_log_event_id));
    expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(0);
  });

  it('says at its end when more could not be loaded, and the line keeps its number', async () => {
    waiting = some(30);
    const mine = await render(<MySiteLogRecords />);
    const tree = await render(<EntriesWithoutJob />);
    server.on(WITHOUT_JOB, () => Promise.reject(noSignal()));
    await reachEnd(tree);
    expect(linesIn(tree, 'no-job-more-failed')).toEqual([
      'Could not load more. Try again.',
      'Load more',
    ]);
    // What is there was read, and nothing says that it is old.
    expect(shown(tree, 'no-job-stale')).toHaveLength(0);
    expect(line(mine)[1]).toBe('20+ ›');
    // It does not ask again by itself.
    const asked = server.sentTo(WITHOUT_JOB).length;
    await reachEnd(tree);
    expect(server.sentTo(WITHOUT_JOB)).toHaveLength(asked);

    server.on(WITHOUT_JOB, part);
    await press(tree, 'no-job-more-failed-refresh');
    expect(listed(tree)).toHaveLength(30);
    expect(line(mine)[1]).toBe('30 ›');
  });
});

it('an entry that is put on a job leaves the list and the number, without another tap', async () => {
  const mine = await render(<MySiteLogRecords />);
  const list = await render(<EntriesWithoutJob />);
  server.on('GET /site-log-events/n1', () => waiting[1]);
  function EntryPage() {
    const q = useQuery({ queryKey: ['site-log', 'event', 'n1'], queryFn: () => getEvent('n1') });
    return q.data ? <EntryJobSection event={q.data} /> : null;
  }
  const page = await render(<EntryPage />);
  server.on('POST /site-log-events/n1/assign-job', () => {
    waiting = [waiting[0], waiting[2]];
    const onJob = entry('n1', { job: 'job-1' });
    server.on('GET /site-log-events/n1', () => onJob);
    return unnamed(onJob);
  });
  await press(page, 'entry-job-pick');
  await press(page, 'job-picker-row-job-1');
  expect(server.sentTo('POST /site-log-events/n1/assign-job')).toEqual([{ job_id: 'job-1' }]);
  expect(rows(list)).toEqual(['n0', 'n2']);
  expect(line(mine)[1]).toBe('2 ›');
});
