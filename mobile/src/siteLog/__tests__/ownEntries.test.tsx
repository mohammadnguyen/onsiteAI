/**
 * "My site log" and entries that were corrected or withdrawn (PRODUCT.md,
 * "Correcting and withdrawing"): withdrawn ones are left out until they are
 * asked for, and both kinds are marked.
 *
 * The real screen, request functions, query cache and words; only the server
 * is the test's. Lives under src/ because a file under app/ is a route.
 */
import React from 'react';
import type { ReactTestRenderer } from 'react-test-renderer';
import type { QueryClient } from '@tanstack/react-query';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), canGoBack: () => true },
}));
jest.mock('react-native-safe-area-context', () => {
  const actual = jest.requireActual('react-native-safe-area-context');
  return { ...actual, SafeAreaView: ({ children }: { children: unknown }) => children };
});
jest.mock('expo-audio', () => ({ useAudioPlayer: () => ({}) }));
jest.mock('expo-sharing', () => ({}));
jest.mock('expo-file-system/legacy', () => require('./support/memfs'));
jest.mock('../../api/client', () => require('./support/fakeServer'));

import { initI18n, setLanguage } from '../../i18n';
import { refreshEntryLists } from '../entryLists';
import MySiteLogRecords from '../../../app/site-log/index';
import { server } from './support/fakeServer';
import {
  WORKER,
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
} from './support/screens';

const MINE = 'GET /site-log-events/mine';

let client: QueryClient;
let entries: ReturnType<typeof entry>[];

beforeAll(async () => {
  await initI18n();
});

beforeEach(async () => {
  server.reset();
  client = freshCache();
  await setLanguage('en');
  signIn(WORKER);
  server.on('GET /jobs', () => [job('job-1', 'Smith House')]);
  entries = [
    entry('e1', { text: 'Fence posts are in' }),
    entry('e2', { text: 'Room 2 leaks', version: 2 }),
    entry('e3', { text: 'Wrong site', version: 3, withdrawn: true }),
  ];
  server.on(MINE, (sent) =>
    entries.filter((e) => sent.include_withdrawn === true || !e.revision.withdrawn),
  );
});

afterEach(unmountAll);

const rows = (tree: ReactTestRenderer) => idsOf(shown(tree, 'record:'));
/** What follows the title of each row, and the mark at its end. */
const marks = (tree: ReactTestRenderer) =>
  linesIn(tree, 'record-status').map((mark, i) => [
    mark,
    linesIn(tree, 'record-meta')[i].endsWith('Corrected'),
  ]);

it('leaves withdrawn entries out until they are asked for, and again afterwards', async () => {
  const tree = await render(<MySiteLogRecords />);
  expect(rows(tree)).toEqual(['e1', 'e2']);
  expect(linesIn(tree, 'mine-withdrawn-toggle')).toEqual(['Show withdrawn']);

  await press(tree, 'mine-withdrawn-toggle');
  expect(rows(tree)).toEqual(['e1', 'e2', 'e3']);
  expect(linesIn(tree, 'mine-withdrawn-toggle')).toEqual(['Hide withdrawn']);

  await press(tree, 'mine-withdrawn-toggle');
  expect(rows(tree)).toEqual(['e1', 'e2']);
  expect(server.sentTo(MINE).slice(0, 2)).toEqual([
    { offset: 0, limit: 20 },
    { offset: 0, limit: 20, include_withdrawn: true },
  ]);
});

it('marks a corrected entry, and a withdrawn one instead of how it was saved', async () => {
  const tree = await render(<MySiteLogRecords />);
  await press(tree, 'mine-withdrawn-toggle');
  expect(marks(tree)).toEqual([
    ['Saved', false],
    ['Saved', true],
    // Its last version is the withdrawal, not a correction.
    ['Withdrawn', false],
  ]);
});

it('an entry withdrawn on its page is gone from the list, or marked where such are shown', async () => {
  const tree = await render(<MySiteLogRecords />);
  entries = [entry('e1', { version: 2, withdrawn: true }), ...entries.slice(1)];
  refreshEntryLists(client);
  await flush();
  expect(rows(tree)).toEqual(['e2']);

  await press(tree, 'mine-withdrawn-toggle');
  entries = [entries[0], entry('e2', { version: 3, withdrawn: true }), entries[2]];
  refreshEntryLists(client);
  await flush();
  expect(rows(tree)).toEqual(['e1', 'e2', 'e3']);
  expect(linesIn(tree, 'record-status')).toEqual(['Withdrawn', 'Withdrawn', 'Withdrawn']);
});
