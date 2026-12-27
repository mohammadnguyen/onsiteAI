/**
 * A task's page says when the entry it was made from has been corrected or
 * withdrawn since (PRODUCT.md, "Correcting and withdrawing"). The task itself
 * stays as it was made.
 *
 * The real page, request functions, query cache and words; only the server is
 * the test's. Lives under src/ because a file under app/ is a route.
 */
import React from 'react';
import type { QueryClient } from '@tanstack/react-query';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({ id: 'task-1' }),
  useFocusEffect: () => undefined,
}));
jest.mock('react-native-safe-area-context', () => {
  const actual = jest.requireActual('react-native-safe-area-context');
  return { ...actual, SafeAreaView: ({ children }: { children: unknown }) => children };
});
jest.mock('@react-native-community/datetimepicker', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../../api/client', () => require('../../siteLog/__tests__/support/fakeServer'));

import type { TaskOut } from '../../api/tasks';
import { initI18n, setLanguage } from '../../i18n';
import { noSignal, server } from '../../siteLog/__tests__/support/fakeServer';
import {
  WORKER,
  entry,
  freshCache,
  linesIn,
  render,
  shown,
  signIn,
  unmountAll,
} from '../../siteLog/__tests__/support/screens';
import TaskDetail from '../../../app/tasks/[id]';

const ENTRY = 'GET /site-log-events/e1';

let client: QueryClient;

/** A task made from version 2 of entry e1. */
function task(readable = true): TaskOut {
  return {
    task_id: 'task-1',
    title: 'Fix the leak in room 3',
    status: 'to_do',
    origin: 'manual',
    due_date: null,
    job: null,
    assignee: null,
    created_by: { user_id: WORKER.user_id, full_name: WORKER.full_name },
    source: { site_log_event_id: 'e1', revision_no: 2, readable, job_id: null },
    permissions: {
      change_status: true,
      edit: true,
      change_assignee: true,
      assign_others: false,
      set_job: false,
      change_job: false,
    },
    created_at: '2026-12-22T00:00:00Z',
    updated_at: '2026-12-22T00:00:00Z',
  };
}

beforeAll(async () => {
  await initI18n();
});

beforeEach(async () => {
  server.reset();
  client = freshCache();
  await setLanguage('en');
  signIn(WORKER);
  server.on('GET /jobs', () => []);
  server.on('GET /tasks/task-1', () => task());
});

afterEach(unmountAll);

it.each([
  ['corrected', 'en', { version: 3 }, 'The source entry has since been corrected (version 3).'],
  ['corrected', 'zh', { version: 3 }, '来源记录之后改过（第 3 版）。'],
  ['withdrawn', 'en', { version: 3, withdrawn: true }, 'The source entry has since been withdrawn.'],
  ['withdrawn', 'zh', { version: 3, withdrawn: true }, '来源记录之后已被撤回。'],
] as const)('%s since (%s)', async (_, language, now, line) => {
  await setLanguage(language);
  server.on(ENTRY, () => entry('e1', now));
  const tree = await render(<TaskDetail />);
  expect(linesIn(tree, 'task-source-changed')).toEqual([line]);
  expect(linesIn(tree, 'task-title-text')).toEqual(['Fix the leak in room 3']);
});

it.each([
  ['not changed since the task was made', () => entry('e1', { version: 2 })],
  ['not to be read just now', () => Promise.reject(noSignal())],
])('says nothing about an entry %s', async (_, answer) => {
  server.on(ENTRY, answer);
  const tree = await render(<TaskDetail />);
  expect(shown(tree, 'task-open-source')).toHaveLength(1);
  expect(shown(tree, 'task-source-changed')).toHaveLength(0);
});

it('neither asks nor speaks about an entry this user may not open (any more)', async () => {
  server.on('GET /tasks/task-1', () => task(false));
  // Read while they still might.
  client.setQueryData(['site-log', 'event', 'e1'], entry('e1', { version: 3 }));
  const tree = await render(<TaskDetail />);
  expect(shown(tree, 'task-source-hidden')).toHaveLength(1);
  expect(shown(tree, 'task-source-changed')).toHaveLength(0);
  expect(server.sentTo(ENTRY)).toHaveLength(0);
});
