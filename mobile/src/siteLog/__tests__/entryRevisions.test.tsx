/**
 * Correcting and withdrawing a saved entry, on the entry's page (PRODUCT.md,
 * "Correcting and withdrawing"): who may, what it asks for, and what the page
 * says when the answer does not come or somebody else was first.
 *
 * The real page, request functions, query cache and words. Only the server is
 * the test's, and it keeps versions the way the real one does. Lives under
 * src/ because a file under app/ is a route.
 */
import { act, type ReactTestRenderer } from 'react-test-renderer';
import React from 'react';
import { ScrollView } from 'react-native';
import type { QueryClient } from '@tanstack/react-query';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({ id: 'e1' }),
  useFocusEffect: () => undefined,
}));
jest.mock('react-native-safe-area-context', () => {
  const actual = jest.requireActual('react-native-safe-area-context');
  return {
    ...actual,
    SafeAreaView: ({ children }: { children: unknown }) => children,
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});
// Leaving, as the native stack reports it: whether it is held, and what is
// asked then. Null while nothing on the page guards it.
type MockPrevented = (o: { data: { action: unknown } }) => void;
let mockLeave: { prevent: boolean; onPrevented: MockPrevented } | null = null;
jest.mock('@react-navigation/native', () => ({
  usePreventRemove: (prevent: boolean, onPrevented: MockPrevented) => {
    mockLeave = { prevent, onPrevented };
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require('react').useEffect(() => () => {
      mockLeave = null;
    }, []);
  },
  useNavigation: () => ({ dispatch: jest.fn() }),
}));
const mockConfirm = jest.fn();
jest.mock('../dialogs', () => ({ confirmDestructive: (o: unknown) => mockConfirm(o) }));
jest.mock('../../api/client', () => require('./support/fakeServer'));
// What the page plays, opens and shares, and the sections that are not about
// the entry's own text (their own tests).
jest.mock('expo-audio', () => ({
  useAudioPlayer: () => ({ pause: jest.fn() }),
  useAudioPlayerStatus: () => ({}),
}));
jest.mock('expo-sharing', () => ({}));
jest.mock('expo-file-system/legacy', () => require('./support/memfs'));
jest.mock('react-native-webview', () => ({ WebView: () => null }));
jest.mock('../../suggestions/EntrySuggestionsSection', () => ({
  EntrySuggestionsSection: () => null,
}));
jest.mock('../../tasks/EntryTasksSection', () => ({ EntryTasksSection: () => null }));
jest.mock('../../potentialVariations/EntryPvSection', () => ({ EntryPvSection: () => null }));

import type { AuthoredEntry, EntryChange, EntryVersion } from '../../api/siteLog';
import { initI18n, setLanguage } from '../../i18n';
import { useAuthStore } from '../../store/auth';
import SiteLogRecordDetail from '../../../app/site-log/[id]';
import { held, httpError, noSignal, server } from './support/fakeServer';
import {
  ADMIN,
  OTHER,
  WORKER,
  at,
  entry,
  flush,
  freshCache,
  job,
  linesIn,
  press,
  render,
  shown,
  signIn,
  unmountAll,
  unnamed,
} from './support/screens';

const READ = 'GET /site-log-events/e1';
const REVISE = 'POST /site-log-events/e1/revisions';
const VERSIONS = 'GET /site-log-events/e1/revisions';
const EVENT_KEY = ['site-log', 'event', 'e1'];

type Person = typeof ADMIN;

// ---- the server's side of entry e1 ------------------------------------------

let captured: AuthoredEntry;
let versions: EntryVersion[];
const newest = () => versions[versions.length - 1];

/** The entry as the server gives it: with its newest version, whose is not said. */
function current(): AuthoredEntry {
  const { reason: _reason, actor: _actor, ...revision } = newest();
  return { ...captured, revision };
}

/** A change that reached the server, whoever hears of it. */
function change(who: Person, what: EntryChange, reason = 'Typo'): void {
  versions.push({
    ...newest(),
    ...what,
    revision_no: newest().revision_no + 1,
    created_at: at(27, 12, '14:05'),
    reason,
    actor: { user_id: who.user_id, full_name: who.full_name },
  });
}

/** The page's change, taken only on top of the newest version. */
function take(who: Person, sent: Record<string, unknown>): unknown {
  if (newest().withdrawn) throw httpError(409, 'The entry is withdrawn');
  if (sent.expected_revision_no !== newest().revision_no) {
    throw httpError(409, 'The entry has changed');
  }
  const { expected_revision_no: _no, reason, ...what } = sent;
  if (what.body_text === newest().body_text) {
    throw httpError(422, 'The text is the same as before');
  }
  change(who, what as EntryChange, reason as string);
  return unnamed(current());
}

/** Entry e1 as it was captured, and who is looking at it. */
function given(reader: Person, writer: Person, text: string | null = 'Room 3 leaks'): void {
  signIn(reader);
  captured = entry('e1', { by: writer, text, files: ['image'], at: at(20, 12, '08:00') });
  versions = [{ ...captured.revision, reason: null, actor: captured.author }];
  server.on(READ, current);
  server.on(VERSIONS, () => [...versions]);
  server.on(REVISE, (sent) => take(reader, sent));
}

// ---- the page ------------------------------------------------------------------

let client: QueryClient;
const open = () => render(<SiteLogRecordDetail />);

beforeAll(async () => {
  await initI18n();
});

beforeEach(async () => {
  jest.clearAllMocks();
  mockLeave = null;
  server.reset();
  client = freshCache();
  await setLanguage('en');
  server.on('GET /jobs', () => [job('job-1', 'Smith House')]);
});

afterEach(unmountAll);

async function type(tree: ReactTestRenderer, id: string, text: string): Promise<void> {
  const [field] = shown(tree, id);
  if (field.props.editable === false) throw new Error(`not editable: ${id}`);
  await act(async () => {
    field.props.onChangeText(text);
  });
}

/** The page reads the entry again, as it does when the app comes back. */
async function readAgain(): Promise<void> {
  void client.invalidateQueries({ queryKey: EVENT_KEY });
  await flush();
}

const body = (tree: ReactTestRenderer) => linesIn(tree, 'detail-body');
const field = (tree: ReactTestRenderer) => shown(tree, 'entry-correction-text')[0]?.props;
const isOff = (tree: ReactTestRenderer, id: string) => shown(tree, id)[0].props.disabled;
/** The cards of the versions on the screen, each as its lines. */
const cards = (tree: ReactTestRenderer) =>
  shown(tree, 'entry-version:').map((n) => linesIn(tree, n.props.testID as string));

/** Everything filled in, up to Save. */
async function correct(tree: ReactTestRenderer, text: string, reason = 'typo'): Promise<void> {
  await press(tree, 'entry-correct');
  await type(tree, 'entry-correction-text', text);
  await press(tree, `reason:${reason}`);
}

const LISTS = [
  ['site-log', 'mine'],
  ['site-log', 'mine', 'with-withdrawn'],
  ['site-log', 'job', 'job-1'],
  ['site-log', 'latest-per-job'],
  ['site-log', 'without-job'],
  ['potential-variations', 'detail', 'pv-1'],
];

const NOT_CONFIRMED = 'We could not confirm that this was saved. Try again.';

// What is asked before typed text goes away, by leaving the page or the form.
const NOT_SAVED = {
  title: 'Discard this change?',
  body: 'It has not been saved. What you typed will be lost.',
  confirmLabel: 'Discard',
  cancelLabel: 'Keep editing',
};
const MAYBE_SAVED = {
  title: 'This change may already be saved',
  body: 'We could not confirm it. Anything that was not saved will be lost.',
  confirmLabel: 'Close',
  cancelLabel: 'Keep editing',
};

/** The user tries to leave the page; what they are asked. */
function askedOnLeaving(): unknown {
  mockConfirm.mockClear();
  if (mockLeave?.prevent) mockLeave.onPrevented({ data: { action: {} } });
  return mockConfirm.mock.lastCall?.[0];
}

/** They go through with what was asked last. */
async function goThrough(): Promise<void> {
  const { onConfirm } = mockConfirm.mock.lastCall?.[0] as { onConfirm: () => void };
  await act(async () => onConfirm());
}

/** The page's own scrolling; nothing here has a size. */
const scrolling = (tree: ReactTestRenderer) =>
  (tree.root.findByType(ScrollView) as unknown as {
    instance: { scrollTo: jest.Mock; scrollToEnd: jest.Mock };
  }).instance;

describe('who may change an entry', () => {
  it.each([
    ['its writer', WORKER, WORKER, true],
    ['the admin, anybody’s', ADMIN, WORKER, true],
    ['nobody else', OTHER, WORKER, false],
  ])('%s', async (_, reader, writer, may) => {
    given(reader, writer);
    const tree = await open();
    expect(body(tree)).toEqual(['Room 3 leaks']);
    expect(linesIn(tree, 'entry-correct')).toEqual(may ? ['Edit'] : []);
    expect(linesIn(tree, 'entry-withdraw')).toEqual(may ? ['Withdraw this entry'] : []);
  });

  it('nobody, once it was withdrawn', async () => {
    given(ADMIN, ADMIN);
    change(ADMIN, { withdrawn: true });
    const tree = await open();
    expect(body(tree)).toEqual(['Room 3 leaks']);
    expect(shown(tree, 'entry-correct')).toHaveLength(0);
    expect(shown(tree, 'entry-withdraw')).toHaveLength(0);
  });
});

describe('an entry with more than one version', () => {
  it('nothing is said or asked for while there is only one', async () => {
    given(WORKER, WORKER);
    const tree = await open();
    expect(shown(tree, 'entry-corrected')).toHaveLength(0);
    expect(shown(tree, 'entry-versions-toggle')).toHaveLength(0);
    expect(server.sentTo(VERSIONS)).toHaveLength(0);
  });

  it.each([
    ['its writer did it: no name', WORKER, OTHER, 'Corrected · version 2 · 27/12 14:05'],
    ['somebody else did: their name', ADMIN, OTHER, 'Corrected · version 2 · 27/12 14:05 · Alex Admin'],
    ['the reader did: "you"', ADMIN, ADMIN, 'Corrected · version 2 · 27/12 14:05 · You'],
  ])('says that it was corrected (%s)', async (_, who, reader, line) => {
    given(reader, WORKER);
    change(who, { body_text: 'Room 2 leaks' });
    const tree = await open();
    expect(body(tree)).toEqual(['Room 2 leaks']);
    expect(linesIn(tree, 'entry-corrected')).toEqual([line]);
  });

  it('shows every version when asked, newest first, to everybody who may read the entry', async () => {
    given(OTHER, WORKER, null);
    change(WORKER, { body_text: 'Room 3 leaks' }, 'Forgot the text');
    change(ADMIN, { body_text: 'Room 2 leaks' }, 'Got it wrong');
    change(ADMIN, { withdrawn: true }, 'Duplicate');
    const tree = await open();
    expect(cards(tree)).toEqual([]);
    await press(tree, 'entry-versions-toggle');
    expect(cards(tree)).toEqual([
      ['Version 4 · Withdrawn · Alex Admin · 27/12 14:05 · Duplicate'],
      ['Version 3 · Alex Admin · 27/12 14:05 · Got it wrong', 'Room 2 leaks'],
      ['Version 2 · Wendy Worker · 27/12 14:05 · Forgot the text', 'Room 3 leaks'],
      ['Version 1 (original) · Wendy Worker · 20/12 08:00', '(no text)'],
    ]);
    await press(tree, 'entry-versions-toggle');
    expect(cards(tree)).toEqual([]);
  });

  it('says so when they cannot be read, and reads them again', async () => {
    given(OTHER, WORKER);
    change(ADMIN, { body_text: 'Room 2 leaks' });
    server.on(VERSIONS, () => Promise.reject(noSignal()));
    const tree = await open();
    // That it was corrected, and when, does not wait for them.
    expect(linesIn(tree, 'entry-corrected')).toEqual(['Corrected · version 2 · 27/12 14:05']);
    await press(tree, 'entry-versions-toggle');
    expect(linesIn(tree, 'entry-versions-failed')).toEqual([
      'Could not load the earlier versions.',
      'Retry',
    ]);
    server.on(VERSIONS, () => [...versions]);
    await press(tree, 'entry-versions-retry');
    expect(cards(tree)).toHaveLength(2);
  });
});

describe('an entry that could not be read again', () => {
  it('says that it may have changed since, and reads it again when asked', async () => {
    given(WORKER, WORKER);
    const tree = await open();
    expect(shown(tree, 'entry-stale')).toHaveLength(0);
    change(ADMIN, { body_text: 'Room 2 leaks' });
    server.on(READ, () => Promise.reject(noSignal()));
    await readAgain();
    expect(body(tree)).toEqual(['Room 3 leaks']);
    expect(linesIn(tree, 'entry-stale')).toEqual([
      'Could not refresh this entry, so what you see may not be its latest state.',
      'Refresh',
    ]);

    // The lists further down failed along with it, and have no button of
    // their own.
    const below = [
      ['tasks', 'event', 'e1'],
      ['potential-variations', 'event', 'e1'],
    ];
    const elsewhere = ['tasks', 'event', 'e2'];
    for (const key of [...below, elsewhere]) client.setQueryData(key, []);

    const again = held<unknown>();
    server.on(READ, () => again.answer);
    await press(tree, 'entry-stale-refresh');
    expect(isOff(tree, 'entry-stale-refresh')).toBe(true);
    for (const key of below) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(client.getQueryState(elsewhere)?.isInvalidated).toBe(false);
    again.give(current());
    await flush();
    expect(body(tree)).toEqual(['Room 2 leaks']);
    expect(shown(tree, 'entry-stale')).toHaveLength(0);
  });
});

describe('correcting the text', () => {
  beforeEach(() => given(WORKER, WORKER));

  it('wants another text and a reason, and then shows the new one', async () => {
    for (const key of LISTS) client.setQueryData(key, []);
    const tree = await open();
    await press(tree, 'entry-correct');
    expect(field(tree)?.value).toBe('Room 3 leaks');
    expect(linesIn(tree, 'entry-correction')).toEqual([
      'Why the change?',
      'Typo',
      'Got it wrong',
      'Other',
      'Something new happened? Write a new entry.',
      'Save',
      'Cancel',
    ]);
    // One "why" at a time.
    expect(shown(tree, 'entry-withdraw')).toHaveLength(0);

    await press(tree, 'reason:typo');
    expect(isOff(tree, 'entry-correction-save')).toBe(true); // the same text
    await type(tree, 'entry-correction-text', '  \n ');
    expect(isOff(tree, 'entry-correction-save')).toBe(true); // no text
    await type(tree, 'entry-correction-text', 'Room 2 leaks');
    await press(tree, 'entry-correction-save');

    expect(server.sentTo(REVISE)).toEqual([
      { expected_revision_no: 1, reason: 'Typo', body_text: 'Room 2 leaks' },
    ]);
    expect(shown(tree, 'entry-correction')).toHaveLength(0);
    expect(body(tree)).toEqual(['Room 2 leaks']);
    expect(linesIn(tree, 'entry-corrected')).toEqual(['Corrected · version 2 · 27/12 14:05']);
    expect(shown(tree, 'entry-withdraw')).toHaveLength(1);
    for (const key of LISTS) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it('shows the answer at once, without waiting for the entry to be read again', async () => {
    const tree = await open();
    await correct(tree, 'Room 2 leaks');
    server.on(READ, () => held().answer);
    await press(tree, 'entry-correction-save');
    expect(body(tree)).toEqual(['Room 2 leaks']);
    // The answer does not say who wrote the entry; the page still knows.
    expect(client.getQueryData<AuthoredEntry>(EVENT_KEY)?.author).toEqual(captured.author);
  });

  it('any other reason is typed, and kept without the spaces around it', async () => {
    const tree = await open();
    await correct(tree, 'Room 2 leaks', 'other');
    expect(isOff(tree, 'entry-correction-save')).toBe(true);
    await type(tree, 'reason-text', '   ');
    expect(isOff(tree, 'entry-correction-save')).toBe(true);
    await type(tree, 'reason-text', ' Mixed up the rooms ');
    // Another choice and back: what was typed is still there.
    await press(tree, 'reason:wrong');
    expect(shown(tree, 'reason-text')).toHaveLength(0);
    await press(tree, 'reason:other');
    expect(shown(tree, 'reason-text')[0].props.value).toBe(' Mixed up the rooms ');
    await press(tree, 'entry-correction-save');
    expect(server.sentTo(REVISE)[0].reason).toBe('Mixed up the rooms');
  });

  it('gives a text to an entry that had only files', async () => {
    given(WORKER, WORKER, null);
    const tree = await open();
    expect(shown(tree, 'detail-body')).toHaveLength(0);
    await correct(tree, 'Room 2 leaks');
    await press(tree, 'entry-correction-save');
    expect(body(tree)).toEqual(['Room 2 leaks']);
  });

  it('Cancel puts everything back and sends nothing, and asks before typed text goes', async () => {
    const tree = await open();
    await press(tree, 'entry-correct');
    await press(tree, 'entry-correction-cancel');
    expect(shown(tree, 'entry-correction')).toHaveLength(0);
    expect(mockConfirm).not.toHaveBeenCalled();

    await correct(tree, 'Room 2 leaks');
    await press(tree, 'entry-correction-cancel');
    expect(mockConfirm).toHaveBeenLastCalledWith(expect.objectContaining(NOT_SAVED));
    expect(field(tree)?.value).toBe('Room 2 leaks');
    await goThrough();
    expect(body(tree)).toEqual(['Room 3 leaks']);
    expect(server.sentTo(REVISE)).toHaveLength(0);
    await press(tree, 'entry-correct');
    expect(field(tree)?.value).toBe('Room 3 leaks');
  });

  it('leaves nothing to change or tap while it is on its way', async () => {
    const answer = held<unknown>();
    server.on(REVISE, () => answer.answer);
    const tree = await open();
    await correct(tree, 'Room 2 leaks');
    await press(tree, 'entry-correction-save');
    expect(shown(tree, 'entry-correction-saving')).toHaveLength(1);
    expect(field(tree)?.editable).toBe(false);
    for (const id of ['reason:wrong', 'entry-correction-save', 'entry-correction-cancel']) {
      expect(isOff(tree, id)).toBe(true);
    }
    answer.give(take(WORKER, server.sentTo(REVISE)[0]));
    await flush();
    expect(shown(tree, 'entry-correction')).toHaveLength(0);
  });

  it('a read that left before the change does not put the old text back', async () => {
    const tree = await open();
    await correct(tree, 'Room 2 leaks');
    const early = held<unknown>();
    const before = current();
    server.on(READ, () => early.answer);
    void client.invalidateQueries({ queryKey: EVENT_KEY });
    server.on(REVISE, (sent) => {
      server.on(READ, current);
      return take(WORKER, sent);
    });
    await press(tree, 'entry-correction-save');
    early.give(before);
    await flush();
    expect(body(tree)).toEqual(['Room 2 leaks']);
  });

  it('an answer that comes after a newer version was read does not put the older one back', async () => {
    const answer = held<unknown>();
    server.on(REVISE, () => answer.answer);
    const tree = await open();
    await correct(tree, 'Room 2 leaks');
    await press(tree, 'entry-correction-save');
    const mine = take(WORKER, server.sentTo(REVISE)[0]);
    change(ADMIN, { body_text: 'Room 4 leaks' });
    await readAgain();
    server.on(READ, () => held().answer);
    answer.give(mine);
    await flush();
    expect(body(tree)).toEqual(['Room 4 leaks']);
  });

  describe('without a usable answer', () => {
    it.each([
      ['no signal', noSignal()],
      ['HTTP 500', httpError(500)],
      ['HTTP 401', httpError(401)],
      ['HTTP 408', httpError(408)],
      ['HTTP 429', httpError(429)],
    ])('%s, but it was saved: the page finds out and says nothing went wrong', async (_, failure) => {
      const tree = await open();
      await correct(tree, 'Room 2 leaks');
      server.on(REVISE, (sent) => {
        take(WORKER, sent);
        throw failure;
      });
      await press(tree, 'entry-correction-save');
      expect(shown(tree, 'entry-correction')).toHaveLength(0);
      expect(body(tree)).toEqual(['Room 2 leaks']);
    });

    it.each([
      ['it was not saved', () => [...versions]],
      ['that cannot be found out either', () => Promise.reject(noSignal())],
    ])('and %s: says so, keeps what was typed, and Save again works', async (_, look) => {
      const tree = await open();
      await correct(tree, 'Room 2 leaks');
      server.on(REVISE, () => Promise.reject(noSignal()));
      server.on(VERSIONS, look);
      await press(tree, 'entry-correction-save');
      expect(linesIn(tree, 'entry-correction-message')).toEqual([NOT_CONFIRMED]);
      expect(field(tree)?.value).toBe('Room 2 leaks');

      server.on(REVISE, (sent) => take(WORKER, sent));
      await press(tree, 'entry-correction-save');
      expect(body(tree)).toEqual(['Room 2 leaks']);
      expect(newest()).toMatchObject({ revision_no: 2, reason: 'Typo' });
    });

    it('a second try is told "changed", and the page sees that the first had worked', async () => {
      const tree = await open();
      await correct(tree, 'Room 2 leaks');
      server.on(REVISE, () => Promise.reject(noSignal()));
      server.on(VERSIONS, () => Promise.reject(noSignal()));
      await press(tree, 'entry-correction-save');
      change(WORKER, { body_text: 'Room 2 leaks' }); // it had arrived, late
      server.on(REVISE, (sent) => take(WORKER, sent));
      server.on(VERSIONS, () => [...versions]);
      await press(tree, 'entry-correction-save');
      expect(shown(tree, 'entry-correction')).toHaveLength(0);
      expect(body(tree)).toEqual(['Room 2 leaks']);
      expect(versions).toHaveLength(2);
    });

    it('and the entry, read again later, shows that it had worked: nothing left to do', async () => {
      const tree = await open();
      await correct(tree, 'Room 2 leaks');
      server.on(REVISE, () => Promise.reject(noSignal()));
      server.on(VERSIONS, () => Promise.reject(noSignal()));
      await press(tree, 'entry-correction-save');
      expect(shown(tree, 'entry-correction-message')).toHaveLength(1);
      change(WORKER, { body_text: 'Room 2 leaks' });
      await readAgain();
      expect(shown(tree, 'entry-correction')).toHaveLength(0);
      expect(body(tree)).toEqual(['Room 2 leaks']);
    });

    it('and the entry, read again later, was changed by somebody else: what was typed stays', async () => {
      const tree = await open();
      await correct(tree, 'Room 2 leaks');
      server.on(REVISE, () => Promise.reject(noSignal()));
      await press(tree, 'entry-correction-save');
      change(ADMIN, { body_text: 'Room 4 leaks' });
      await readAgain();
      expect(field(tree)?.value).toBe('Room 2 leaks');
      expect(linesIn(tree, 'entry-correction-message')).toEqual([NOT_CONFIRMED]);
    });

    it('leaving says that it may be saved, whatever is in the field by now', async () => {
      const tree = await open();
      await correct(tree, 'Room 2 leaks');
      server.on(REVISE, () => Promise.reject(noSignal()));
      server.on(VERSIONS, () => Promise.reject(noSignal()));
      server.on(READ, () => Promise.reject(noSignal()));
      await press(tree, 'entry-correction-save');
      for (const text of ['Room 2 leaks', 'Room 2 leaks badly', 'Room 3 leaks']) {
        // eslint-disable-next-line no-await-in-loop
        await type(tree, 'entry-correction-text', text);
        expect(askedOnLeaving()).toMatchObject(MAYBE_SAVED);
      }
      await press(tree, 'entry-correction-cancel');
      expect(mockConfirm).toHaveBeenLastCalledWith(expect.objectContaining(MAYBE_SAVED));
      await goThrough();
      // The old text, and that it may not be the latest.
      expect(body(tree)).toEqual(['Room 3 leaks']);
      expect(shown(tree, 'entry-stale')).toHaveLength(1);
    });

    it('it was saved, but the old text is wanted after all: Save puts that back', async () => {
      const tree = await open();
      await correct(tree, 'Room 2 leaks');
      server.on(REVISE, (sent) => {
        take(WORKER, sent);
        throw noSignal();
      });
      server.on(VERSIONS, () => Promise.reject(noSignal()));
      server.on(READ, () => Promise.reject(noSignal()));
      await press(tree, 'entry-correction-save');

      await type(tree, 'entry-correction-text', 'Room 3 leaks');
      const answer = held<unknown>();
      server.on(REVISE, () => answer.answer);
      server.on(VERSIONS, () => [...versions]);
      await press(tree, 'entry-correction-save');
      expect(askedOnLeaving()).toMatchObject({ title: 'Still saving this change' });
      answer.fail(httpError(409, 'The entry has changed'));
      await flush();
      expect(linesIn(tree, 'entry-correction-message')[0]).toMatch(/^Your earlier change is saved/);

      server.on(REVISE, (sent) => take(WORKER, sent));
      server.on(READ, current);
      await press(tree, 'entry-correction-save');
      expect(body(tree)).toEqual(['Room 3 leaks']);
      expect(newest().revision_no).toBe(3);
    });

    it('it was not saved, and the old text is put back: nothing left to do, in no other words', async () => {
      const tree = await open();
      await correct(tree, 'Room 2 leaks');
      server.on(REVISE, () => Promise.reject(noSignal()));
      await press(tree, 'entry-correction-save');
      await type(tree, 'entry-correction-text', 'Room 3 leaks');

      // The server refuses the same text once more, and the page does not
      // pass that on: it looks at the versions.
      server.on(REVISE, (sent) => take(WORKER, sent));
      server.on(VERSIONS, () => Promise.reject(noSignal()));
      await press(tree, 'entry-correction-save');
      expect(linesIn(tree, 'entry-correction-message')).toEqual([NOT_CONFIRMED]);

      server.on(VERSIONS, () => [...versions]);
      await press(tree, 'entry-correction-save');
      expect(shown(tree, 'entry-correction')).toHaveLength(0);
      expect(body(tree)).toEqual(['Room 3 leaks']);
      expect(versions).toHaveLength(1);
    });

    it('it was saved, and somebody has changed the entry since: shows theirs', async () => {
      const tree = await open();
      await correct(tree, 'Room 2 leaks');
      server.on(REVISE, (sent) => {
        take(WORKER, sent);
        change(ADMIN, { body_text: 'Rooms 2 and 3 leak' });
        throw noSignal();
      });
      await press(tree, 'entry-correction-save');
      expect(shown(tree, 'entry-correction')).toHaveLength(0);
      expect(body(tree)).toEqual(['Rooms 2 and 3 leak']);
    });
  });

  describe('when the entry is no longer as it was', () => {
    it('somebody else changed it: shows theirs, keeps mine, and Save again puts mine on top', async () => {
      const tree = await open();
      await correct(tree, 'Room 2 leaks');
      change(ADMIN, { body_text: 'Room 4 leaks' }, 'Got it wrong');
      await press(tree, 'entry-correction-save');
      expect(linesIn(tree, 'entry-correction-message')).toEqual([
        'Alex Admin has just changed this entry; their text is shown above. Yours is not saved. ' +
          'Tap Save again and yours becomes the newest version.',
      ]);
      expect(cards(tree)).toEqual([
        ['Version 2 · Alex Admin · 27/12 14:05 · Got it wrong', 'Room 4 leaks'],
      ]);
      expect(field(tree)?.value).toBe('Room 2 leaks');

      await press(tree, 'entry-correction-save');
      expect(server.sentTo(REVISE).map((r) => r.expected_revision_no)).toEqual([1, 2]);
      expect(body(tree)).toEqual(['Room 2 leaks']);
      await press(tree, 'entry-versions-toggle');
      expect(cards(tree).map((lines) => lines[1])).toEqual([
        'Room 2 leaks',
        'Room 4 leaks',
        'Room 3 leaks',
      ]);
    });

    it('somebody else wrote the very same: nothing left to save', async () => {
      const tree = await open();
      await correct(tree, 'Room 2 leaks');
      change(ADMIN, { body_text: 'Room 2 leaks' });
      await press(tree, 'entry-correction-save');
      expect(shown(tree, 'entry-correction')).toHaveLength(0);
      expect(versions).toHaveLength(2);
    });

    it('somebody else wrote the very same, and it was changed again: mine is not saved', async () => {
      const tree = await open();
      await correct(tree, 'Room 2 leaks');
      change(ADMIN, { body_text: 'Room 2 leaks' });
      change(ADMIN, { body_text: 'Room 4 leaks' });
      await press(tree, 'entry-correction-save');
      expect(linesIn(tree, 'entry-correction-message')[0]).toMatch(/Yours is not saved/);
      expect(cards(tree)[0][1]).toBe('Room 4 leaks');
    });

    it('an earlier try of mine had worked, and I typed on: says which of the two is saved', async () => {
      const tree = await open();
      await correct(tree, 'Room 2 leaks');
      server.on(REVISE, (sent) => {
        take(WORKER, sent);
        throw noSignal();
      });
      server.on(VERSIONS, () => Promise.reject(noSignal()));
      server.on(READ, () => Promise.reject(noSignal()));
      await press(tree, 'entry-correction-save');
      expect(linesIn(tree, 'entry-correction-message')).toEqual([NOT_CONFIRMED]);

      await type(tree, 'entry-correction-text', 'Room 2 leaks badly');
      given(WORKER, WORKER);
      change(WORKER, { body_text: 'Room 2 leaks' });
      await press(tree, 'entry-correction-save');
      expect(linesIn(tree, 'entry-correction-message')).toEqual([
        'Your earlier change is saved, see above. What is in the field now is not: tap Save again.',
      ]);
      expect(cards(tree)).toEqual([['Version 2 · You · 27/12 14:05 · Typo', 'Room 2 leaks']]);

      await press(tree, 'entry-correction-save');
      expect(body(tree)).toEqual(['Room 2 leaks badly']);
      expect(newest().revision_no).toBe(3);
    });

    it('it was withdrawn: says so, and what was typed can still be read', async () => {
      const tree = await open();
      await correct(tree, 'Room 2 leaks');
      change(ADMIN, { withdrawn: true }, 'Duplicate');
      await press(tree, 'entry-correction-save');
      expect(linesIn(tree, 'entry-correction')).toEqual([
        'This entry has been withdrawn, so your change was not saved.',
        'Close',
      ]);
      expect(field(tree)).toMatchObject({ value: 'Room 2 leaks', editable: false });
      expect(linesIn(tree, 'entry-withdrawn')[1]).toBe('Alex Admin · 27/12 14:05 · Duplicate');

      // There is no more editing to go on with.
      await press(tree, 'entry-correction-cancel');
      expect(mockConfirm).toHaveBeenLastCalledWith(
        expect.objectContaining({ ...NOT_SAVED, cancelLabel: 'Cancel' }),
      );
      await goThrough();
      expect(body(tree)).toEqual(['Room 3 leaks']);
      expect(shown(tree, 'entry-correct')).toHaveLength(0);
    });

    it('it was withdrawn before anything was typed: there is nothing left to do', async () => {
      const tree = await open();
      await press(tree, 'entry-correct');
      change(ADMIN, { withdrawn: true });
      await readAgain();
      expect(shown(tree, 'entry-correction')).toHaveLength(0);
      expect(shown(tree, 'entry-withdrawn')).toHaveLength(1);
    });

    it('it was withdrawn after a save without an answer: that one is not saved any more', async () => {
      const tree = await open();
      await correct(tree, 'Room 2 leaks');
      server.on(REVISE, () => Promise.reject(noSignal()));
      await press(tree, 'entry-correction-save');
      change(ADMIN, { withdrawn: true });
      await readAgain();
      expect(linesIn(tree, 'entry-correction-message')[0]).toMatch(/so your change was not saved/);
      expect(askedOnLeaving()).toMatchObject({ ...NOT_SAVED, cancelLabel: 'Cancel' });
    });

    it('found out by the page itself: nothing that was typed goes away', async () => {
      const tree = await open();
      await correct(tree, 'Room 2 leaks');
      change(ADMIN, { body_text: 'Room 4 leaks' });
      await readAgain();
      expect(field(tree)).toMatchObject({ value: 'Room 2 leaks', editable: true });
      change(ADMIN, { withdrawn: true });
      await readAgain();
      expect(field(tree)).toMatchObject({ value: 'Room 2 leaks', editable: false });
      expect(linesIn(tree, 'entry-correction')).toContain('Close');

      // The page does not move under it either, until it is closed.
      const { scrollTo } = scrolling(tree);
      expect(scrollTo).not.toHaveBeenCalled();
      await press(tree, 'entry-correction-cancel');
      await goThrough();
      expect(scrollTo.mock.calls).toEqual([[{ y: 0 }]]);
    });
  });

  it.each([
    ['not theirs (any more)', httpError(403, 'Only its author or an admin can change an entry'), 'Not saved. You can no longer change this entry.'],
    ['not to be seen any more', httpError(404, 'Site log event not found'), 'Not saved. You can no longer change this entry.'],
    ['a text the server does not take', httpError(422, 'The text is too long'), 'Not saved. The text is too long'],
    ['a server without this (404)', httpError(404, 'Not Found'), "Not saved. Entries can't be corrected at the moment. Try again later."],
    ['a server without this (405)', httpError(405, 'Method Not Allowed'), "Not saved. Entries can't be corrected at the moment. Try again later."],
  ])('refused, %s: says so and keeps what was typed', async (_, no, message) => {
    const tree = await open();
    await correct(tree, 'Room 2 leaks');
    server.on(REVISE, () => Promise.reject(no));
    await press(tree, 'entry-correction-save');
    expect(linesIn(tree, 'entry-correction-message')).toEqual([message]);
    expect(field(tree)?.value).toBe('Room 2 leaks');
    // The answer was clear: there was nothing to look up.
    expect(server.sentTo(VERSIONS)).toHaveLength(0);
  });

  it.each([
    ['the answer', REVISE, false],
    ['the failure', REVISE, true],
    ['the list of versions', VERSIONS, false],
    ['the failure to read it', VERSIONS, true],
  ])('another account signed in before %s came: nothing of it is kept', async (_, late, fails) => {
    const tree = await open();
    await correct(tree, 'Room 2 leaks');
    const answer = held<unknown>();
    server.on(REVISE, () => Promise.reject(noSignal()));
    server.on(late, () => answer.answer);
    await press(tree, 'entry-correction-save');
    const asked = [READ, VERSIONS].map((route) => server.sentTo(route).length);
    act(() => useAuthStore.setState({ sessionNonce: 2 }));
    const saved = take(WORKER, server.sentTo(REVISE)[0]);
    if (fails) answer.fail(noSignal());
    else answer.give(late === REVISE ? saved : versions);
    await flush();
    expect(client.getQueryData<AuthoredEntry>(EVENT_KEY)?.revision.revision_no).toBe(1);
    expect([READ, VERSIONS].map((route) => server.sentTo(route).length)).toEqual(asked);
    expect(shown(tree, 'entry-correction-message')).toHaveLength(0);
  });

  it('leaving the page asks first, as long as there is something to lose', async () => {
    const tree = await open();
    await press(tree, 'entry-correct');
    expect(mockLeave?.prevent).toBe(false);
    await type(tree, 'entry-correction-text', 'Room 2 leaks');
    expect(mockLeave?.prevent).toBe(true);
    expect(askedOnLeaving()).toMatchObject(NOT_SAVED);

    const answer = held<unknown>();
    server.on(REVISE, () => answer.answer);
    await press(tree, 'reason:typo');
    await press(tree, 'entry-correction-save');
    // Not "discard": it can no longer be taken back.
    expect(askedOnLeaving()).toMatchObject({
      title: 'Still saving this change',
      confirmLabel: 'Leave anyway',
      cancelLabel: 'Stay',
    });

    answer.give(take(WORKER, server.sentTo(REVISE)[0]));
    await flush();
    expect(mockLeave).toBeNull();
  });
});

describe('withdrawing the entry', () => {
  beforeEach(() => given(WORKER, WORKER));

  /** The box as the phone lays it out, after which the page is another length. */
  const laidOut = (tree: ReactTestRenderer, y: number, height: number) =>
    act(() =>
      shown(tree, 'entry-withdraw-box')[0].props.onLayout({
        nativeEvent: { layout: { x: 16, y, width: 358, height } },
      }),
    );
  const resized = (tree: ReactTestRenderer) =>
    act(() => tree.root.findByType(ScrollView).props.onContentSizeChange(390, 1400));
  /** A finger on the page, to scroll it or on something in it. */
  const touch = (tree: ReactTestRenderer) =>
    act(() => tree.root.findByType(ScrollView).props.onTouchStart());

  it('says what happens, asks why, and only then does it', async () => {
    for (const key of LISTS) client.setQueryData(key, []);
    const tree = await open();
    await press(tree, 'entry-withdraw');
    expect(linesIn(tree, 'entry-withdraw-box')).toEqual([
      'Withdraw this entry',
      'It will no longer be shown in the lists or on the job. Its text and files are kept, and ' +
        'tasks and potential variations made from it stay as they are. This cannot be undone.',
      'Why withdraw it?',
      'Recorded by mistake',
      'Duplicate',
      'Other',
      'Withdraw',
      'Cancel',
    ]);
    expect(isOff(tree, 'entry-withdraw-confirm')).toBe(true);
    await press(tree, 'reason:duplicate');
    expect(server.sentTo(REVISE)).toHaveLength(0);
    await press(tree, 'entry-withdraw-confirm');

    expect(server.sentTo(REVISE)).toEqual([
      { expected_revision_no: 1, reason: 'Duplicate', withdrawn: true },
    ]);
    expect(linesIn(tree, 'entry-withdrawn')).toEqual([
      'Withdrawn',
      'You · 27/12 14:05 · Duplicate',
      'No longer shown in the lists or on the job. The text and files are kept.',
    ]);
    expect(body(tree)).toEqual(['Room 3 leaks']);
    expect(shown(tree, 'attachment-row')).toHaveLength(1);
    for (const id of ['entry-withdraw', 'entry-withdraw-box', 'entry-correct', 'entry-corrected']) {
      expect(shown(tree, id)).toHaveLength(0);
    }
    expect(shown(tree, 'entry-versions-toggle')).toHaveLength(1);
    for (const key of LISTS) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it.each([
    ['the answer', () => undefined, () => [...versions]],
    ['the list of versions', () => { throw noSignal(); }, () => [...versions]],
    ['its own next read', () => { throw noSignal(); }, () => Promise.reject(noSignal())],
  ])('goes to its top when it says so, and learned it from %s', async (_, lose, look) => {
    const tree = await open();
    const { scrollTo, scrollToEnd } = scrolling(tree);
    await press(tree, 'entry-withdraw');
    laidOut(tree, 900, 240);
    await press(tree, 'reason:mistake');
    expect(scrollTo).not.toHaveBeenCalled();
    let saidSo = 0;
    scrollTo.mockImplementationOnce(() => {
      saidSo = shown(tree, 'entry-withdrawn').length;
    });
    server.on(REVISE, (sent) => {
      const answer = take(WORKER, sent);
      lose();
      return answer;
    });
    server.on(VERSIONS, look);
    await press(tree, 'entry-withdraw-confirm');
    expect(scrollTo.mock.calls).toEqual([[{ y: 0 }]]);
    expect(saidSo).toBe(1);
    // The page is shorter now, and stays where it is.
    resized(tree);
    expect(scrollToEnd).toHaveBeenCalledTimes(1);
  });

  it('the box is scrolled into view when it opens or grows, not when it only moves', async () => {
    const tree = await open();
    const { scrollToEnd } = scrolling(tree);
    await press(tree, 'entry-withdraw');
    expect(scrollToEnd).not.toHaveBeenCalled();
    laidOut(tree, 900, 240);
    expect(scrollToEnd).toHaveBeenCalledTimes(1);
    // Something opened above it. Its height can differ by the rounding then.
    laidOut(tree, 1300, 240.34);
    expect(scrollToEnd).toHaveBeenCalledTimes(1);
    // The line to type a reason in.
    laidOut(tree, 1300, 290);
    expect(scrollToEnd).toHaveBeenCalledTimes(2);

    await press(tree, 'entry-withdraw-cancel');
    await press(tree, 'entry-withdraw');
    laidOut(tree, 1300, 240);
    expect(scrollToEnd).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['is touched', 'onTouchStart'],
    // iOS does this by itself, without a touch on the page.
    ['goes to its top by a tap on the clock', 'onScrollToTop'],
  ])('and stays in view when something appears further up, until the page %s', async (_, moved) => {
    const tree = await open();
    const { scrollToEnd } = scrolling(tree);
    resized(tree);
    expect(scrollToEnd).not.toHaveBeenCalled();
    await press(tree, 'entry-withdraw');
    laidOut(tree, 900, 240);
    await press(tree, 'reason:mistake');
    for (const route of [REVISE, VERSIONS, READ]) server.on(route, () => Promise.reject(noSignal()));
    touch(tree);
    await press(tree, 'entry-withdraw-confirm');
    // What became of it is said first, in the box; then, on top of the page,
    // that the entry could not be read again.
    expect(shown(tree, 'entry-withdraw-message')).toHaveLength(1);
    laidOut(tree, 900, 270);
    expect(scrollToEnd).toHaveBeenCalledTimes(2);
    expect(shown(tree, 'entry-stale')).toHaveLength(1);
    resized(tree);
    expect(scrollToEnd).toHaveBeenCalledTimes(3);

    act(() => tree.root.findByType(ScrollView).props[moved]());
    resized(tree);
    expect(scrollToEnd).toHaveBeenCalledTimes(3);
  });

  it('can be left again, reason and all', async () => {
    const tree = await open();
    await press(tree, 'entry-withdraw');
    await press(tree, 'reason:mistake');
    await press(tree, 'entry-withdraw-cancel');
    expect(shown(tree, 'entry-withdraw-box')).toHaveLength(0);
    await press(tree, 'entry-withdraw');
    expect(isOff(tree, 'entry-withdraw-confirm')).toBe(true);
    expect(server.sentTo(REVISE)).toHaveLength(0);
  });

  it('leaves nothing to tap while it is on its way, a correction included', async () => {
    const answer = held<unknown>();
    server.on(REVISE, () => answer.answer);
    const tree = await open();
    await press(tree, 'entry-withdraw');
    await press(tree, 'reason:mistake');
    expect(isOff(tree, 'entry-correct')).toBe(false);
    await press(tree, 'entry-withdraw-confirm');
    expect(shown(tree, 'entry-withdraw-saving')).toHaveLength(1);
    const buttons = [
      'reason:duplicate',
      'entry-withdraw-confirm',
      'entry-withdraw-cancel',
      // It would take the box away, with what the box has to say.
      'entry-correct',
    ];
    for (const id of buttons) expect(isOff(tree, id)).toBe(true);
    answer.fail(noSignal());
    await flush();
    expect(shown(tree, 'entry-withdraw-message')).toHaveLength(1);
    for (const id of buttons) expect(isOff(tree, id)).toBe(false);
  });

  it('no usable answer, but it is withdrawn: shows that, and nothing went wrong', async () => {
    const tree = await open();
    await press(tree, 'entry-withdraw');
    await press(tree, 'reason:mistake');
    server.on(REVISE, (sent) => {
      take(WORKER, sent);
      throw noSignal();
    });
    // Seen in the list of versions, before the entry itself is read again.
    server.on(READ, () => held().answer);
    await press(tree, 'entry-withdraw-confirm');
    expect(linesIn(tree, 'entry-withdrawn')[1]).toBe('You · 27/12 14:05 · Recorded by mistake');
    expect(shown(tree, 'entry-withdraw-box')).toHaveLength(0);
  });

  it('no usable answer, and it is not: says so, keeps the reason, and trying again works', async () => {
    const tree = await open();
    await press(tree, 'entry-withdraw');
    await press(tree, 'reason:mistake');
    server.on(REVISE, () => Promise.reject(noSignal()));
    await press(tree, 'entry-withdraw-confirm');
    expect(linesIn(tree, 'entry-withdraw-message')).toEqual([
      'We could not confirm that this was withdrawn. Try again.',
    ]);
    server.on(REVISE, (sent) => take(WORKER, sent));
    await press(tree, 'entry-withdraw-confirm');
    expect(shown(tree, 'entry-withdrawn')).toHaveLength(1);
    expect(versions).toHaveLength(2);
  });

  it('left without an answer: it may have worked all the same, and the page keeps saying so', async () => {
    const tree = await open();
    await press(tree, 'entry-withdraw');
    await press(tree, 'reason:mistake');
    server.on(REVISE, (sent) => {
      take(WORKER, sent);
      throw noSignal();
    });
    server.on(VERSIONS, () => Promise.reject(noSignal()));
    server.on(READ, () => Promise.reject(noSignal()));
    await press(tree, 'entry-withdraw-confirm');
    await press(tree, 'entry-withdraw-cancel');
    expect(shown(tree, 'entry-withdraw-box')).toHaveLength(0);
    expect(linesIn(tree, 'entry-withdraw-message')).toEqual([
      'We could not confirm that this was withdrawn. Try again.',
    ]);
    // On top of the page as well, with a way to find out.
    server.on(VERSIONS, () => [...versions]);
    server.on(READ, current);
    await press(tree, 'entry-stale-refresh');
    expect(shown(tree, 'entry-withdrawn')).toHaveLength(1);
    expect(shown(tree, 'entry-withdraw-message')).toHaveLength(0);
  });

  it('a refusal is not repeated once the box was left', async () => {
    const tree = await open();
    await press(tree, 'entry-withdraw');
    await press(tree, 'reason:mistake');
    server.on(REVISE, () => Promise.reject(httpError(404, 'Not Found')));
    await press(tree, 'entry-withdraw-confirm');
    expect(shown(tree, 'entry-withdraw-message')).toHaveLength(1);
    await press(tree, 'entry-withdraw-cancel');
    expect(shown(tree, 'entry-withdraw-message')).toHaveLength(0);
  });

  it('the text was changed meanwhile: shows it, and wants another tap', async () => {
    const tree = await open();
    await press(tree, 'entry-withdraw');
    await press(tree, 'reason:mistake');
    change(ADMIN, { body_text: 'Room 2 leaks' });
    await press(tree, 'entry-withdraw-confirm');
    expect(linesIn(tree, 'entry-withdraw-message')).toEqual([
      'This entry has just been changed; the new text is shown above. Tap again if it should ' +
        'still be withdrawn.',
    ]);
    expect(body(tree)).toEqual(['Room 2 leaks']);
    expect(shown(tree, 'entry-withdrawn')).toHaveLength(0);
    await press(tree, 'entry-withdraw-confirm');
    expect(server.sentTo(REVISE).map((r) => r.expected_revision_no)).toEqual([1, 2]);
    expect(shown(tree, 'entry-withdrawn')).toHaveLength(1);
  });

  it('the page has read a newer text since the box was opened: that alone does not count as seen', async () => {
    const tree = await open();
    await press(tree, 'entry-withdraw');
    await press(tree, 'reason:mistake');
    change(ADMIN, { body_text: 'Room 2 leaks' });
    await readAgain();
    await press(tree, 'entry-withdraw-confirm');
    expect(shown(tree, 'entry-withdraw-message')).toHaveLength(1);
    expect(shown(tree, 'entry-withdrawn')).toHaveLength(0);
  });

  it('somebody else was first: it is withdrawn, and says by whom', async () => {
    const tree = await open();
    await press(tree, 'entry-withdraw');
    await press(tree, 'reason:mistake');
    change(ADMIN, { withdrawn: true }, 'Duplicate');
    await press(tree, 'entry-withdraw-confirm');
    expect(linesIn(tree, 'entry-withdrawn')[1]).toBe('Alex Admin · 27/12 14:05 · Duplicate');
    expect(shown(tree, 'entry-withdraw-message')).toHaveLength(0);
  });

  it.each([
    [httpError(403, 'Only its author or an admin can change an entry'), 'Not withdrawn. You can no longer change this entry.'],
    [httpError(422, 'The reason can have at most 500 characters'), 'Not withdrawn. The reason can have at most 500 characters'],
    [httpError(404, 'Not Found'), "Not withdrawn. Entries can't be withdrawn at the moment. Try again later."],
  ])('refused (%s): says so', async (no, message) => {
    const tree = await open();
    await press(tree, 'entry-withdraw');
    await press(tree, 'reason:mistake');
    server.on(REVISE, () => Promise.reject(no));
    await press(tree, 'entry-withdraw-confirm');
    expect(linesIn(tree, 'entry-withdraw-message')).toEqual([message]);
    expect(shown(tree, 'entry-withdrawn')).toHaveLength(0);
  });

  it('says that it is withdrawn, and when, even while the versions cannot be read', async () => {
    given(ADMIN, WORKER);
    change(WORKER, { withdrawn: true }, 'Duplicate');
    server.on(VERSIONS, () => Promise.reject(noSignal()));
    const tree = await open();
    expect(linesIn(tree, 'entry-withdrawn').slice(0, 2)).toEqual(['Withdrawn', '27/12 14:05']);
  });
});

describe('in Chinese', () => {
  beforeEach(() => setLanguage('zh'));

  it('corrects, with the reason in the words that were tapped', async () => {
    given(WORKER, WORKER, '3 号房漏水');
    const tree = await open();
    await press(tree, 'entry-correct');
    expect(linesIn(tree, 'entry-correction')).toEqual([
      '为什么改？',
      '打错字',
      '写错了',
      '其他',
      '新发生的事，请另写一条记录。',
      '保存',
      '取消',
    ]);
    await type(tree, 'entry-correction-text', '2 号房漏水');
    await press(tree, 'reason:typo');
    await press(tree, 'entry-correction-save');
    expect(newest()).toMatchObject({ body_text: '2 号房漏水', reason: '打错字' });
    expect(linesIn(tree, 'entry-corrected')).toEqual(['已修改 · 第 2 版 · 27/12 14:05']);
    await press(tree, 'entry-versions-toggle');
    expect(cards(tree)).toEqual([
      ['第 2 版 · 你 · 27/12 14:05 · 打错字', '2 号房漏水'],
      ['第 1 版（原文） · 你 · 20/12 08:00', '3 号房漏水'],
    ]);
  });

  it('withdraws', async () => {
    given(WORKER, WORKER, '3 号房漏水');
    const tree = await open();
    await press(tree, 'entry-withdraw');
    await press(tree, 'reason:duplicate');
    await press(tree, 'entry-withdraw-confirm');
    expect(linesIn(tree, 'entry-withdrawn')).toEqual([
      '已撤回',
      '你 · 27/12 14:05 · 重复了',
      '列表和项目页里不再显示。文字和附件都还在。',
    ]);
  });
});
