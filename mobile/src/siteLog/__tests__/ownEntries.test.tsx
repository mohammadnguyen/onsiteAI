/**
 * "My site log" and entries that were corrected or withdrawn (PRODUCT.md,
 * "Correcting and withdrawing"): withdrawn ones are left out until they are
 * asked for, and both kinds are marked.
 *
 * The real screen, request functions, query cache and words; only the server
 * is the test's. Lives under src/ because a file under app/ is a route.
 */
import { act, type ReactTestRenderer } from 'react-test-renderer';
import React from 'react';
import { FlatList } from 'react-native';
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
import { held, noSignal, server } from './support/fakeServer';
import { phoneWith } from './support/phone';
import {
  WORKER,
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
  server.on(MINE, mine);
});

/** The part of the list that was asked for, as the server has it now. */
function mine(sent: Record<string, unknown>) {
  const from = Number(sent.offset);
  return entries
    .filter((e) => sent.include_withdrawn === true || !e.revision.withdrawn)
    .slice(from, from + Number(sent.limit));
}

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

it('before it has any row, a read from before a change does not count', async () => {
  const early = held<unknown>();
  const before = entries.slice(0, 2);
  server.on(MINE, () => early.answer);
  const tree = await render(<MySiteLogRecords />);
  entries = [entry('e1', { version: 2, withdrawn: true }), ...entries.slice(1)];
  server.on(MINE, mine);
  refreshEntryLists(client);
  early.give(before);
  await flush();
  expect(rows(tree)).toEqual(['e2']);
});

it('says when it could not be read again, and reads it again when asked', async () => {
  const tree = await render(<MySiteLogRecords />);
  entries = [entry('e1', { version: 2, withdrawn: true }), ...entries.slice(1)];
  server.on(MINE, () => Promise.reject(noSignal()));
  refreshEntryLists(client);
  await flush();
  expect(rows(tree)).toEqual(['e1', 'e2']);
  expect(linesIn(tree, 'mine-stale')).toEqual([
    'Could not refresh, so what is shown here may be out of date.',
    'Refresh',
  ]);

  const again = held<unknown>();
  server.on(MINE, () => again.answer);
  await press(tree, 'mine-stale-refresh');
  expect(shown(tree, 'mine-stale-refresh')[0].props.disabled).toBe(true);
  again.give(entries.slice(1, 2));
  await flush();
  expect(rows(tree)).toEqual(['e2']);
  expect(shown(tree, 'mine-stale')).toHaveLength(0);
});

it('without any entry on the screen it says that once', async () => {
  entries = [];
  const tree = await render(<MySiteLogRecords />);
  server.on(MINE, () => Promise.reject(noSignal()));
  refreshEntryLists(client);
  await flush();
  expect(linesOf(tree.root)).toContainEqual(
    expect.stringMatching(/^We could not reach the server/),
  );
  expect(shown(tree, 'mine-stale')).toHaveLength(0);
});

describe('at the end of the list', () => {
  const texts = (tree: ReactTestRenderer) =>
    (tree.root.findByType(FlatList).props.data as typeof entries).map((e) => e.revision.body_text);
  const reachEnd = async (tree: ReactTestRenderer) => {
    await act(async () => {
      tree.root.findByType(FlatList).props.onEndReached();
    });
    await flush();
  };
  const offsets = () => server.sentTo(MINE).map((sent) => sent.offset);
  const NO_MORE = ['Could not load more. Try again.', 'Load more'];

  /** Thirty entries, twenty of them on the screen; the first is corrected then. */
  async function corrected(): Promise<ReactTestRenderer> {
    entries = Array.from({ length: 30 }, (_, i) => entry(`n${i}`, { text: `Note ${i}` }));
    const tree = await render(<MySiteLogRecords />);
    expect(texts(tree)).toHaveLength(20);
    entries = [entry('n0', { text: 'Note 0, corrected', version: 2 }), ...entries.slice(1)];
    return tree;
  }

  it('waits for a re-read that is under way: the old rows must not stay', async () => {
    const tree = await corrected();
    const again = held<unknown>();
    server.on(MINE, () => again.answer);
    refreshEntryLists(client);
    await flush();
    await reachEnd(tree);
    server.on(MINE, mine);
    again.give(entries.slice(0, 20));
    await flush();
    expect(texts(tree)).toHaveLength(30);
    expect(texts(tree)[0]).toBe('Note 0, corrected');
    // Joined, not started over.
    expect(offsets()).toEqual([0, 0, 20]);
  });

  it('waits also for the re-read that took the place of that one', async () => {
    const tree = await corrected();
    server.on(MINE, () => held().answer);
    refreshEntryLists(client);
    await flush();
    await reachEnd(tree);
    const again = held<unknown>();
    server.on(MINE, () => again.answer);
    refreshEntryLists(client);
    await flush();
    server.on(MINE, mine);
    again.give(entries.slice(0, 20));
    await flush();
    expect(texts(tree)).toHaveLength(30);
    expect(texts(tree)[0]).toBe('Note 0, corrected');
    expect(offsets()).toEqual([0, 0, 0, 20]);
  });

  it('after a failed re-read, loads more when asked, and reads what is there again before', async () => {
    const tree = await corrected();
    server.on(MINE, () => Promise.reject(noSignal()));
    refreshEntryLists(client);
    await flush();
    await reachEnd(tree);
    expect(offsets()).toEqual([0, 0]);
    expect(linesIn(tree, 'mine-more-failed')).toEqual(NO_MORE);
    await press(tree, 'mine-more-failed-refresh');
    expect(offsets()).toEqual([0, 0, 0]);
    expect(shown(tree, 'mine-stale')).toHaveLength(1);

    server.on(MINE, mine);
    await press(tree, 'mine-more-failed-refresh');
    expect(texts(tree)).toHaveLength(30);
    expect(texts(tree)[0]).toBe('Note 0, corrected');
    for (const id of ['mine-stale', 'mine-more-failed']) expect(shown(tree, id)).toHaveLength(0);
  });

  it('that wish outlives another read taking the place of its own', async () => {
    const tree = await corrected();
    server.on(MINE, () => Promise.reject(noSignal()));
    refreshEntryLists(client);
    await flush();
    server.on(MINE, () => held().answer);
    await press(tree, 'mine-more-failed-refresh');
    server.on(MINE, mine);
    refreshEntryLists(client);
    await flush();
    expect(texts(tree)).toHaveLength(30);
    expect(offsets()).toEqual([0, 0, 0, 0, 20]);
  });

  it('but ends with the page: nobody is left to ask for more', async () => {
    const tree = await corrected();
    const again = held<unknown>();
    server.on(MINE, () => again.answer);
    refreshEntryLists(client);
    await flush();
    await reachEnd(tree);
    act(() => tree.unmount());
    // Without an answer, so that asking without end would end here.
    server.on(MINE, () => held().answer);
    again.give(entries.slice(0, 20));
    await flush();
    expect(offsets()).toEqual([0, 0]);
  });

  it('and with the list: showing the withdrawn ones too is another one', async () => {
    const tree = await corrected();
    server.on(MINE, () => held().answer);
    refreshEntryLists(client);
    await flush();
    await reachEnd(tree);
    server.on(MINE, mine);
    await press(tree, 'mine-withdrawn-toggle');
    expect(texts(tree)).toHaveLength(20);
    expect(offsets()).toEqual([0, 0, 0]);
  });

  it('which finds its own end, also when it is just as long', async () => {
    const tree = await corrected();
    await press(tree, 'mine-withdrawn-toggle');
    server.on(MINE, () => held().answer);
    await press(tree, 'mine-withdrawn-toggle');
    const phone = phoneWith(tree, 'mine-more-failed');
    await phone.start();
    await phone.toTheEnd();
    expect(texts(tree)).toHaveLength(20);
    server.on(MINE, mine);
    await press(tree, 'mine-withdrawn-toggle');
    await phone.settle();
    expect(texts(tree)).toHaveLength(30);
  });

  it('asks for the next part once, and after a failure not again by itself', async () => {
    const tree = await corrected();
    expect(shown(tree, 'mine-more-failed')).toHaveLength(0);
    server.on(MINE, () => Promise.reject(noSignal()));
    await act(async () => {
      const { onEndReached } = tree.root.findByType(FlatList).props;
      onEndReached();
      onEndReached();
    });
    await flush();
    // Its spinner has come and gone, which counts as reaching the end again.
    await reachEnd(tree);
    expect(offsets()).toEqual([0, 20]);
    expect(linesIn(tree, 'mine-more-failed')).toEqual(NO_MORE);
    // The rows that are there were not found to be old.
    expect(shown(tree, 'mine-stale')).toHaveLength(0);

    server.on(MINE, mine);
    await press(tree, 'mine-more-failed-refresh');
    expect(texts(tree)).toHaveLength(30);
    expect(offsets()).toEqual([0, 20, 20]);
    expect(shown(tree, 'mine-more-failed')).toHaveLength(0);
  });
});
