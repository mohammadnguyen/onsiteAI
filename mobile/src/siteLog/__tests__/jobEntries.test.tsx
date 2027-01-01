/**
 * A job's Site Log entries on the Jobs list and on the job's page
 * (DEC-SITELOG-JOB-001).
 *
 * The real screens, request functions, query cache and words; only the server
 * is the test's. Lives under src/ because a file under app/ is a route.
 */
import { act, type ReactTestRenderer } from 'react-test-renderer';
import React from 'react';
import { Alert, FlatList } from 'react-native';
import { notifyManager, type QueryClient } from '@tanstack/react-query';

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
jest.mock('../../api/client', () => require('./support/fakeServer'));
// Parts of the two screens with their own requests, none of them about this.
jest.mock('../../components/NewJobModal', () => ({ NewJobModal: () => null }));
jest.mock('../../components/RecentCapturesList', () => ({ RecentCapturesList: () => null }));
jest.mock('../../potentialVariations/JobPvRow', () => ({ JobPvRow: () => null }));

import { initI18n, setLanguage } from '../../i18n';
import { refreshEntryLists } from '../entryLists';
import JobsScreen from '../../../app/(tabs)/jobs';
import JobDetailScreen from '../../../app/jobs/[id]/index';
import { held, httpError, noSignal, server } from './support/fakeServer';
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
  press,
  render,
  shown,
  signIn,
  unmountAll,
  unnamed,
} from './support/screens';

const LATEST = 'GET /site-log-events/latest-per-job';
const ENTRIES = 'GET /jobs/job-1/site-log-events';
const EXPENSES = 'GET /expenses';

let client: QueryClient;

beforeAll(async () => {
  await initI18n();
});

beforeEach(async () => {
  jest.clearAllMocks();
  server.reset();
  client = freshCache();
  await setLanguage('en');
});

afterEach(unmountAll);

describe('the Jobs list', () => {
  beforeEach(() => {
    signIn(ADMIN);
    server.on('GET /jobs', () => [
      job('job-1', 'Smith House'),
      job('job-2', 'Lee Unit'),
      job('job-3', 'Park Shed'),
    ]);
  });

  it('shows the newest entry of each job that has one, with the day it was recorded', async () => {
    server.on(LATEST, () => [
      entry('e1', { text: 'Fence posts are in\nGate next week', at: at(22, 12), job: 'job-1' }),
      entry('e2', { text: null, files: ['audio'], at: at(9, 3), job: 'job-2' }),
    ]);
    const tree = await render(<JobsScreen />);
    expect(linesIn(tree, 'job-latest-job-1')).toEqual(['Latest entry 22/12', 'Fence posts are in']);
    expect(linesIn(tree, 'job-latest-job-2')).toEqual(['Latest entry 09/03', '1 voice note']);
    expect(shown(tree, 'job-latest-job-3')).toHaveLength(0);
  });

  it('reads the same in Chinese', async () => {
    await setLanguage('zh');
    server.on(LATEST, () => [
      entry('e1', { text: '围栏立柱装好了', at: at(22, 12), job: 'job-1' }),
      entry('e2', { text: null, files: ['audio'], at: at(9, 3), job: 'job-2' }),
    ]);
    const tree = await render(<JobsScreen />);
    expect(linesIn(tree, 'job-latest-job-1')).toEqual(['最新记录 22/12', '围栏立柱装好了']);
    expect(linesIn(tree, 'job-latest-job-2')).toEqual(['最新记录 09/03', '1 条语音']);
  });

  it.each([
    ['en', 'Your latest entry 22/12'],
    ['zh', '你的最新记录 22/12'],
  ] as const)('is "your" latest where only the reader’s own are given (%s)', async (lang, label) => {
    await setLanguage(lang);
    signIn(WORKER);
    server.on(LATEST, () => [entry('e1', { at: at(22, 12) })]);
    const tree = await render(<JobsScreen />);
    expect(linesIn(tree, 'job-latest-job-1')[0]).toBe(label);
  });

  it('does not say whose before it knows who is reading', async () => {
    server.on('GET /auth/me', () => held().answer);
    server.on(LATEST, () => [entry('e1', { at: at(22, 12) })]);
    const tree = await render(<JobsScreen />);
    expect(linesIn(tree, 'job-latest-job-1')[0]).toBe('Latest entry 22/12');
  });

  it('shows none on an archived job', async () => {
    server.on('GET /jobs', () => [job('job-1', 'Smith House', 'completed')]);
    server.on(LATEST, () => [entry('e1')]);
    const tree = await render(<JobsScreen />);
    await press(tree, 'jobs-filter-archived');
    expect(shown(tree, 'job-row-job-1')).toHaveLength(1);
    expect(shown(tree, 'job-latest-')).toHaveLength(0);
  });

  it.each([
    ['has not answered yet', () => held().answer],
    ['cannot be reached', () => Promise.reject(noSignal())],
    ['does not have it (an older server)', () => Promise.reject(httpError(422))],
  ])('is whole without the entries, when the server %s', async (_, answer) => {
    server.on(LATEST, answer);
    const tree = await render(<JobsScreen />);
    expect(shown(tree, 'job-row-')).toHaveLength(3);
    expect(shown(tree, 'job-latest-')).toHaveLength(0);
  });

  it('asks again on pull to refresh', async () => {
    server.on(LATEST, () => []);
    const tree = await render(<JobsScreen />);
    server.on(LATEST, () => [entry('e1', { text: 'Gate is on' })]);
    await act(async () => {
      tree.root.findByType(FlatList).props.refreshControl.props.onRefresh();
    });
    await flush();
    expect(linesIn(tree, 'job-latest-job-1')).toContain('Gate is on');
  });
});

describe('the job page', () => {
  beforeEach(() => {
    signIn(ADMIN);
    server.on('GET /jobs/job-1', () => job('job-1', 'Smith House'));
    server.on(EXPENSES, () => ({ items: [], total: 0 }));
  });

  const openAll = (tree: ReactTestRenderer) => press(tree, 'job-tab-site_log');
  const many = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => entry(`e${from + i}`));

  it('shows the five newest entries first, each with its day and its writer', async () => {
    server.on(ENTRIES, () => [
      entry('e1', { text: 'Fence posts are in', at: at(22, 12), by: OTHER }),
      entry('e2', { text: null, files: ['image', 'image', 'image'], at: at(21, 12), by: ADMIN }),
      ...many(3, 4),
    ]);
    const tree = await render(<JobDetailScreen />);
    const rows = shown(tree, 'job-card-entry:');
    expect(idsOf(rows)).toEqual(['e1', 'e2', 'e3', 'e4', 'e5']);
    expect(linesIn(tree, 'job-card-entry:e1')).toEqual(['Fence posts are in', '22/12 Oscar Other']);
    expect(linesIn(tree, 'job-card-entry:e2')).toEqual(['3 photos', '21/12 You']);
    // The builder sees everybody's, so there is nothing to explain.
    expect(shown(tree, 'job-card-own-only')).toHaveLength(0);

    // Above the money cards.
    const order = shown(tree, 'job-').map((n) => n.props.testID);
    expect(order).toContain('job-financial-overview');
    expect(order.indexOf('job-site-log-card')).toBeLessThan(order.indexOf('job-financial-overview'));

    await press(tree, 'job-card-entry:e2');
    expect(mockRouter.navigate).toHaveBeenCalledWith('/site-log/e2');
  });

  it('opens all of them, newest first, with time, writer, place and files', async () => {
    server.on(ENTRIES, () => [
      entry('e1', {
        text: 'Fence posts are in',
        files: ['image', 'image', 'image'],
        place: 'Back yard',
        at: at(22, 12),
        by: OTHER,
      }),
      entry('e2', { text: null, files: ['audio'], at: at(21, 12, '07:05'), by: ADMIN }),
      ...many(3, 4),
    ]);
    const tree = await render(<JobDetailScreen />);
    await press(tree, 'job-site-log-all');
    expect(idsOf(shown(tree, 'job-entry:'))).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'e6']);
    expect(linesIn(tree, 'job-entry:e1')).toEqual([
      'Fence posts are in',
      '22/12 15:40 · Oscar Other · Back yard · 3 photos',
    ]);
    // The files are the title when there is no text, and not said twice.
    expect(linesIn(tree, 'job-entry:e2')).toEqual(['1 voice note', '21/12 07:05 · You']);
    // The builder sees everybody's, so there is nothing to explain.
    expect(shown(tree, 'job-entries-own-only')).toHaveLength(0);
    await press(tree, 'job-entry:e6');
    expect(mockRouter.navigate).toHaveBeenCalledWith('/site-log/e6');
  });

  it('counts only the files that arrived, and says when some did not', async () => {
    server.on(ENTRIES, () => [
      entry('e1', { text: 'Fence posts are in', files: ['image'], lost: ['image', 'audio'], at: at(22, 12) }),
      entry('e2', { text: null, lost: ['image'], at: at(21, 12) }),
    ]);
    const tree = await render(<JobDetailScreen />);
    expect(linesIn(tree, 'job-card-entry:e2')[0]).toBe('Not all files have arrived');
    await openAll(tree);
    expect(linesIn(tree, 'job-entry:e1')[1]).toBe(
      '22/12 15:40 · Wendy Worker · 1 photo · Not all files have arrived',
    );
    expect(linesIn(tree, 'job-entry:e2')).toEqual([
      '(no text)',
      '21/12 15:40 · Wendy Worker · Not all files have arrived',
    ]);
  });

  it('tells a worker that only their own entries are listed', async () => {
    signIn(WORKER);
    server.on(ENTRIES, () => [entry('e1', { by: WORKER })]);
    const tree = await render(<JobDetailScreen />);
    expect(linesIn(tree, 'job-card-entry:e1')[1]).toBe('22/12 You');
    expect(linesIn(tree, 'job-card-own-only')).toEqual(['Only the entries you wrote are shown.']);
    await openAll(tree);
    expect(shown(tree, 'job-entries-own-only')).toHaveLength(1);
  });

  it('without entries: no card, and the list says for whom there are none', async () => {
    server.on(ENTRIES, () => []);
    const admin = await render(<JobDetailScreen />);
    expect(shown(admin, 'job-site-log-card')).toHaveLength(0);
    await openAll(admin);
    expect(linesIn(admin, 'job-entries-empty')).toEqual(['No site log entries on this job yet.']);

    unmountAll();
    client = freshCache();
    signIn(WORKER);
    const worker = await render(<JobDetailScreen />);
    await openAll(worker);
    // Somebody else may well have written one: "none on this job" could be
    // wrong, and this user could not tell.
    expect(linesIn(worker, 'job-entries-empty')[0]).toMatch(/^You have not written/);
  });

  it('claims neither while it does not know who is reading', async () => {
    server.on('GET /auth/me', () => Promise.reject(noSignal()));
    server.on(ENTRIES, () => []);
    const none = await render(<JobDetailScreen />);
    await openAll(none);
    expect(linesIn(none, 'job-entries-empty')).toEqual(['No entries to show.']);

    unmountAll();
    client = freshCache();
    server.on(ENTRIES, () => [entry('e1')]);
    const one = await render(<JobDetailScreen />);
    expect(shown(one, 'job-card-own-only')).toHaveLength(0);
    await openAll(one);
    expect(shown(one, 'job-entries-own-only')).toHaveLength(0);
  });

  it('entries that could not be read are not "no entries", and can be asked for again', async () => {
    server.on(ENTRIES, () => Promise.reject(noSignal()));
    const tree = await render(<JobDetailScreen />);
    expect(shown(tree, 'job-financial-overview')).toHaveLength(1);
    expect(shown(tree, 'job-site-log-card')).toHaveLength(0);
    await openAll(tree);
    expect(shown(tree, 'job-entries-failed')).toHaveLength(1);
    expect(shown(tree, 'job-entries-empty')).toHaveLength(0);

    server.on(ENTRIES, () => [entry('e1')]);
    await press(tree, 'job-entries-retry');
    expect(idsOf(shown(tree, 'job-entry:'))).toEqual(['e1']);
    expect(shown(tree, 'job-entries-failed')).toHaveLength(0);
  });

  it('shows nothing from a server that would list everybody’s entries to a worker', async () => {
    signIn(WORKER);
    // One nameless entry is enough to know such a server by.
    server.on(ENTRIES, () => [
      entry('e1', { by: WORKER }),
      unnamed(entry('e2', { text: 'Not for you', by: OTHER })),
    ]);
    const tree = await render(<JobDetailScreen />);
    expect(shown(tree, 'job-site-log-card')).toHaveLength(0);
    await openAll(tree);
    expect(shown(tree, 'job-entries-unsupported')).toHaveLength(1);
    expect(JSON.stringify(tree.toJSON())).not.toContain('Not for you');
  });

  it('keeps what it has when a later read fails, and says it may be out of date', async () => {
    server.on(ENTRIES, () => [entry('e1')]);
    const tree = await render(<JobDetailScreen />);
    expect(shown(tree, 'job-card-stale')).toHaveLength(0);

    server.on(ENTRIES, () => Promise.reject(noSignal()));
    refreshEntryLists(client);
    await flush();
    expect(idsOf(shown(tree, 'job-card-entry:'))).toEqual(['e1']);
    expect(shown(tree, 'job-card-stale')).toHaveLength(1);
    await openAll(tree);
    expect(idsOf(shown(tree, 'job-entry:'))).toEqual(['e1']);
    expect(shown(tree, 'job-entries-stale')).toHaveLength(1);

    const again = held<unknown>();
    server.on(ENTRIES, () => again.answer);
    await press(tree, 'job-entries-retry');
    // Once is enough: a second tap would only start over.
    expect(shown(tree, 'job-entries-retry')[0].props.disabled).toBe(true);
    again.give([entry('e2'), entry('e1')]);
    await flush();
    expect(idsOf(shown(tree, 'job-entry:'))).toEqual(['e2', 'e1']);
    expect(shown(tree, 'job-entries-stale')).toHaveLength(0);
  });

  describe('page by page', () => {
    it('loads the next twenty; an entry pushed down by a new one is listed once', async () => {
      server.on(ENTRIES, ({ offset }) => (offset === 0 ? many(1, 20) : many(20, 3)));
      const tree = await render(<JobDetailScreen />);
      await openAll(tree);
      expect(shown(tree, 'job-entry:')).toHaveLength(20);
      await press(tree, 'job-entries-more');
      expect(server.sentTo(ENTRIES)).toEqual([
        { offset: 0, limit: 20 },
        { offset: 20, limit: 20 },
      ]);
      const ids = idsOf(shown(tree, 'job-entry:'));
      expect(ids).toHaveLength(22);
      expect(new Set(ids).size).toBe(22);
      expect(shown(tree, 'job-entries-more')).toHaveLength(0);
    });

    it('a last page that is exactly full ends quietly', async () => {
      server.on(ENTRIES, ({ offset }) => (offset === 0 ? many(1, 20) : []));
      const tree = await render(<JobDetailScreen />);
      await openAll(tree);
      await press(tree, 'job-entries-more');
      expect(shown(tree, 'job-entry:')).toHaveLength(20);
      expect(shown(tree, 'job-entries-more')).toHaveLength(0);
    });

    it('a next page that fails keeps the rows and the button', async () => {
      server.on(ENTRIES, ({ offset }) =>
        offset === 0 ? many(1, 20) : Promise.reject(noSignal()),
      );
      const tree = await render(<JobDetailScreen />);
      await openAll(tree);
      await press(tree, 'job-entries-more');
      expect(shown(tree, 'job-entry:')).toHaveLength(20);
      expect(linesIn(tree, 'job-entries-more-failed')).toEqual(['Could not load more. Try again.']);
      // Not the note about the first page: that one was read.
      expect(shown(tree, 'job-entries-stale')).toHaveLength(0);

      const again = held<unknown>();
      server.on(ENTRIES, ({ offset }) => (offset === 0 ? many(1, 20) : again.answer));
      await press(tree, 'job-entries-more');
      // Nothing has failed while it is still trying.
      expect(shown(tree, 'job-entries-more-failed')).toHaveLength(0);
      again.give(many(21, 1));
      await flush();
      expect(shown(tree, 'job-entry:')).toHaveLength(21);
      expect(shown(tree, 'job-entries-more-failed')).toHaveLength(0);
    });

    it('waits while the list is being read again: the newest must not get lost', async () => {
      server.on(ENTRIES, () => many(1, 20));
      const tree = await render(<JobDetailScreen />);
      await openAll(tree);
      const again = held<unknown>();
      server.on(ENTRIES, () => again.answer);
      refreshEntryLists(client);
      await flush();
      expect(shown(tree, 'job-entries-more')[0].props.disabled).toBe(true);
      again.give([entry('new'), ...many(1, 19)]);
      await flush();
      expect(idsOf(shown(tree, 'job-entry:'))[0]).toBe('new');
      expect(shown(tree, 'job-entries-more')[0].props.disabled).toBe(false);
    });

    it('after a failed refresh, reads the first page again before the next one', async () => {
      server.on(ENTRIES, () => many(1, 20));
      const tree = await render(<JobDetailScreen />);
      await openAll(tree);
      server.on(ENTRIES, () => Promise.reject(noSignal()));
      refreshEntryLists(client);
      await flush();
      // Said at the end of the list too, where the button is.
      expect(linesIn(tree, 'job-entries-more-failed')).toEqual([
        'Could not refresh, so what is shown here may be out of date.',
      ]);

      const again = held<unknown>();
      server.on(ENTRIES, () => again.answer);
      await press(tree, 'job-entries-more');
      expect(shown(tree, 'job-entries-more')[0].props.disabled).toBe(true);
      expect(shown(tree, 'job-entries-more-failed')).toHaveLength(0);
      // Still no signal: nothing older is added to it, and it is said again.
      again.fail(noSignal());
      await flush();
      expect(server.sentTo(ENTRIES).every((r) => r.offset === 0)).toBe(true);
      expect(shown(tree, 'job-entries-stale')).toHaveLength(1);
      expect(shown(tree, 'job-entries-more-failed')).toHaveLength(1);

      server.on(ENTRIES, ({ offset }) =>
        offset === 0 ? [entry('new'), ...many(1, 19)] : many(20, 4),
      );
      await press(tree, 'job-entries-more');
      const ids = idsOf(shown(tree, 'job-entry:'));
      expect(ids).toHaveLength(24);
      expect(ids[0]).toBe('new');
      expect(shown(tree, 'job-entries-stale')).toHaveLength(0);
      expect(shown(tree, 'job-entries-more-failed')).toHaveLength(0);
    });

    it.each([
      ['outlives another read taking the place of that one', true, [0, 0, 0, 0, 20]],
      ['ends with the page', false, [0, 0, 0]],
    ])('that wish %s', async (_, stays, asked) => {
      server.on(ENTRIES, () => many(1, 20));
      const tree = await render(<JobDetailScreen />);
      await openAll(tree);
      server.on(ENTRIES, () => Promise.reject(noSignal()));
      refreshEntryLists(client);
      await flush();
      const again = held<unknown>();
      server.on(ENTRIES, () => again.answer);
      await press(tree, 'job-entries-more');
      if (stays) {
        server.on(ENTRIES, ({ offset }) => (offset === 0 ? many(1, 20) : many(21, 4)));
        refreshEntryLists(client);
        await flush();
        expect(shown(tree, 'job-entry:')).toHaveLength(24);
      } else {
        act(() => tree.unmount());
        // Without an answer, so that asking without end would end here.
        server.on(ENTRIES, () => held().answer);
        again.give(many(1, 20));
        await flush();
      }
      expect(server.sentTo(ENTRIES).map((sent) => sent.offset)).toEqual(asked);
    });

    it('and is not lost when the page hears of the read only after the tap, as on a phone', async () => {
      server.on(ENTRIES, () => many(1, 20));
      const tree = await render(<JobDetailScreen />);
      await openAll(tree);
      server.on(ENTRIES, () => Promise.reject(noSignal()));
      refreshEntryLists(client);
      await flush();
      server.on(ENTRIES, ({ offset }) => (offset === 0 ? many(1, 20) : many(21, 4)));
      const later: (() => void)[] = [];
      notifyManager.setScheduler((tell) => later.push(tell));
      try {
        await press(tree, 'job-entries-more');
      } finally {
        notifyManager.setScheduler(queueMicrotask);
      }
      await act(async () => later.forEach((tell) => tell()));
      await flush();
      expect(shown(tree, 'job-entry:')).toHaveLength(24);
    });
  });

  it('offers to delete the job only while it has no entries', async () => {
    server.on(ENTRIES, () => [entry('e1')]);
    const used = await render(<JobDetailScreen />);
    expect(shown(used, 'job-archive')).toHaveLength(1);
    expect(shown(used, 'job-delete')).toHaveLength(0);

    unmountAll();
    client = freshCache();
    server.on(ENTRIES, () => []);
    const unused = await render(<JobDetailScreen />);
    expect(shown(unused, 'job-delete')).toHaveLength(1);
  });
});

it('a reopened job shows its newest entry on the Jobs list again', async () => {
  signIn(ADMIN);
  const jobIs = (status: 'active' | 'completed') => {
    server.on('GET /jobs', () => [job('job-1', 'Smith House', status)]);
    server.on('GET /jobs/job-1', () => job('job-1', 'Smith House', status));
    server.on(LATEST, () => (status === 'active' ? [entry('e1', { text: 'Fence posts are in' })] : []));
  };
  jobIs('completed');
  server.on(EXPENSES, () => ({ items: [], total: 0 }));
  server.on(ENTRIES, () => [entry('e1', { text: 'Fence posts are in' })]);
  server.on('PATCH /jobs/job-1', () => {
    jobIs('active');
    return job('job-1', 'Smith House');
  });
  const list = await render(<JobsScreen />);
  const page = await render(<JobDetailScreen />);

  const asked = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await press(page, 'job-reopen');
  const yes = asked.mock.calls[0][2]?.[1];
  asked.mockRestore();
  await act(async () => {
    yes?.onPress?.();
  });
  await flush();
  expect(server.sentTo('PATCH /jobs/job-1')).toEqual([{ status: 'active' }]);
  expect(linesIn(list, 'job-latest-job-1')).toContain('Fence posts are in');
});

it('a saved entry shows on the Jobs list and on the job’s page without another tap', async () => {
  signIn(WORKER);
  server.on('GET /jobs', () => [job('job-1', 'Smith House')]);
  server.on('GET /jobs/job-1', () => job('job-1', 'Smith House'));
  server.on(EXPENSES, () => ({ items: [], total: 0 }));
  server.on(LATEST, () => []);
  server.on(ENTRIES, () => []);
  const list = await render(<JobsScreen />);
  const page = await render(<JobDetailScreen />);
  expect(shown(list, 'job-latest-')).toHaveLength(0);

  // What the capture screen does once the server has the entry.
  const saved = entry('e1', { text: 'Fence posts are in' });
  server.on(LATEST, () => [saved]);
  server.on(ENTRIES, () => [saved]);
  refreshEntryLists(client);
  await flush();
  expect(linesIn(list, 'job-latest-job-1')).toContain('Fence posts are in');
  expect(linesIn(page, 'job-card-entry:e1')).toContain('Fence posts are in');
});
