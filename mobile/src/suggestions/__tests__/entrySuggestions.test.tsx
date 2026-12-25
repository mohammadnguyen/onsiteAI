/**
 * AI suggestions on an entry's page (DEC-AI-SUGGEST-001): when they are drawn
 * at all, what each state says, and what adding and saying no send.
 *
 * The real section, request functions, query cache and words, above the real
 * lists of the entry's tasks and flags; only the server is the test's.
 */
import { act, type ReactTestRenderer } from 'react-test-renderer';
import React from 'react';
import { useQuery, type QueryClient } from '@tanstack/react-query';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...a: unknown[]) => mockPush(...a) } }));
jest.mock('../../api/client', () => require('../../siteLog/__tests__/support/fakeServer'));
// `expoConfig` is a non-configurable getter on the real module.
const mockConfig: { extra: unknown } = { extra: undefined };
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    get expoConfig() {
      return mockConfig;
    },
  },
}));

import { getEvent } from '../../api/siteLog';
import type { ReadingState, SuggestionKind, SuggestionOut, SuggestionsOut } from '../../api/suggestions';
import { initI18n, setLanguage } from '../../i18n';
import { EntryPvSection } from '../../potentialVariations/EntryPvSection';
import { held, httpError, noSignal, server } from '../../siteLog/__tests__/support/fakeServer';
import {
  WORKER,
  entry,
  flush,
  freshCache,
  job,
  linesIn,
  linesOf,
  press,
  render,
  shown,
  signIn,
  unmountAll,
} from '../../siteLog/__tests__/support/screens';
import { useAuthStore } from '../../store/auth';
import { EntryTasksSection } from '../../tasks/EntryTasksSection';
import { EntrySuggestionsSection } from '../EntrySuggestionsSection';

const ENTRY = 'GET /site-log-events/e1';
const LOOK = 'GET /site-log-events/e1/suggestions';
const ASK = 'POST /site-log-events/e1/suggestions';
const ADD_TASK = 'POST /site-log-events/e1/tasks';
const ADD_FLAG = 'POST /site-log-events/e1/potential-variations';
const TASKS = 'GET /site-log-events/e1/tasks';
const EVENT_KEY = ['site-log', 'event', 'e1'];

function EntryPage() {
  const q = useQuery({ queryKey: EVENT_KEY, queryFn: () => getEvent('e1') });
  if (!q.data) return null;
  return (
    <>
      <EntrySuggestionsSection event={q.data} />
      <EntryTasksSection eventId="e1" withdrawn={false} />
      <EntryPvSection eventId="e1" withdrawn={false} />
    </>
  );
}

const NO_DETAILS = {
  requester: null,
  person: null,
  trade: null,
  location: null,
  when: null,
  due: null,
  dependency: null,
};

function suggestion(
  id: string,
  kind: SuggestionKind,
  wording: string,
  o: Partial<SuggestionOut> = {},
): SuggestionOut {
  return {
    candidate_id: id,
    kind,
    wording,
    details: NO_DETAILS,
    dates_counted_from: null,
    status: 'open',
    final_wording: null,
    record_id: null,
    ...o,
  };
}

const FACT = suggestion('s-fact', 'site_log_fact', 'Client visited in the afternoon');
const TASK = suggestion('s-task', 'task', 'Call the plumber back');
const FLAG = suggestion('s-flag', 'potential_variation', 'Client wants a wider window');

const found = (...suggestions: SuggestionOut[]): SuggestionsOut => ({
  available: true,
  state: 'read',
  max_chars: 4000,
  suggestions,
});
const without = (state: ReadingState): SuggestionsOut => ({ ...found(), state });
const OFF: SuggestionsOut = { ...found(), available: false, state: null };

const taskOut = (id: string, title: string) => ({ task_id: id, title, status: 'to_do' });

const WHAT_IS_SENT =
  "For testing: made-up notes only. The text, its date and time and the job's name are sent to Anthropic (Claude).";

let client: QueryClient;

beforeAll(async () => {
  await initI18n();
});

beforeEach(async () => {
  jest.clearAllMocks();
  server.reset();
  client = freshCache();
  await setLanguage('en');
  mockConfig.extra = { variant: 'test' };
  signIn(WORKER);
  server.on('GET /jobs', () => [job('job-1', 'Smith House'), job('job-2', 'Lee Unit')]);
  server.on(ENTRY, () => entry('e1', { text: 'Client was here. Call the plumber back.' }));
  server.on(TASKS, () => []);
  server.on('GET /site-log-events/e1/potential-variations', () => []);
});

afterEach(() => {
  unmountAll();
  jest.useRealTimers();
});

/**
 * The repeated check runs on the test's own clock from here on. Everything
 * else keeps the real one: rendering and the query cache wait on it.
 */
function withCheckClock(): void {
  jest.useFakeTimers({
    doNotFake: [
      'Date',
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'setImmediate',
      'clearImmediate',
      'setTimeout',
      'clearTimeout',
    ],
  });
}

/** That much time goes by on it. */
async function pass(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  await flush();
}

const section = (tree: ReactTestRenderer) => linesIn(tree, 'entry-suggestions');
const card = (tree: ReactTestRenderer, id: string) => linesIn(tree, `suggestion:${id}`);

/** The page reads again, as it does when the app comes back to the front. */
async function readAgain(): Promise<void> {
  void client.invalidateQueries({ queryKey: ['suggestions'] });
  await flush();
}

async function type(tree: ReactTestRenderer, id: string, text: string): Promise<void> {
  await act(async () => {
    shown(tree, `suggestion-input:${id}`)[0].props.onChangeText(text);
  });
}

describe('when nothing is drawn', () => {
  it.each([
    ['the real app', { variant: 'default' }],
    ['an app that does not say which one it is', undefined],
  ])('%s: and its server is not even asked', async (_, extra) => {
    mockConfig.extra = extra;
    server.on(LOOK, () => found(TASK));
    const tree = await render(<EntryPage />);
    expect(shown(tree, 'entry-tasks')).toHaveLength(1);
    expect(shown(tree, 'entry-suggestions')).toHaveLength(0);
    expect(server.sentTo(LOOK)).toHaveLength(0);
  });

  it.each([
    ['withdrawn', { withdrawn: true }],
    ['without text', { text: null }],
    ['with nothing but spaces', { text: ' \n ' }],
  ])('an entry that is %s', async (_, o) => {
    server.on(ENTRY, () => entry('e1', o));
    server.on(LOOK, () => without('unread'));
    const tree = await render(<EntryPage />);
    expect(shown(tree, 'entry-suggestions')).toHaveLength(0);
    expect(server.sentTo(LOOK)).toHaveLength(0);
  });

  it('switched off, over, or not known to the server', async () => {
    for (const answer of [() => OFF, () => Promise.reject(httpError(404))]) {
      unmountAll();
      client = freshCache();
      server.on(LOOK, answer);
      // eslint-disable-next-line no-await-in-loop
      const tree = await render(<EntryPage />);
      expect(server.sentTo(LOOK).length).toBeGreaterThan(0);
      expect(shown(tree, 'entry-suggestions')).toHaveLength(0);
    }
  });

  it('not before the server has answered', async () => {
    const answer = held<SuggestionsOut>();
    server.on(LOOK, () => answer.answer);
    const tree = await render(<EntryPage />);
    expect(shown(tree, 'entry-suggestions')).toHaveLength(0);
    answer.give(without('unread'));
    await flush();
    expect(shown(tree, 'entry-suggestions')).toHaveLength(1);
  });
});

describe('having an entry read', () => {
  it('happens on a tap only, after saying where the text goes', async () => {
    server.on(LOOK, () => without('unread'));
    const reading = held<SuggestionsOut>();
    server.on(ASK, () => reading.answer);
    const tree = await render(<EntryPage />);
    expect(section(tree)).toEqual([
      'AI suggestions',
      'Have AI read this entry',
      WHAT_IS_SENT,
    ]);
    expect(server.sentTo(ASK)).toHaveLength(0);

    await press(tree, 'suggestions-ask');
    // Not known to have arrived: whoever leaves now may find nothing.
    expect(section(tree)).toEqual(['AI suggestions', 'Sending…']);
    server.on(LOOK, () => without('reading'));
    await readAgain();
    expect(section(tree)).toEqual([
      'AI suggestions',
      'AI is reading… You can leave this page. The result will be here when you come back.',
    ]);

    reading.give(found(TASK));
    await flush();
    expect(card(tree, 's-task')).toContain('Call the plumber back');
    expect(server.sentTo(ASK)).toHaveLength(1);
  });

  it('goes on without the page: the result is there on coming back', async () => {
    server.on(LOOK, () => without('unread'));
    server.on(ASK, () => held<SuggestionsOut>().answer);
    await press(await render(<EntryPage />), 'suggestions-ask');
    unmountAll();
    client = freshCache();

    server.on(LOOK, () => without('reading'));
    const stillReading = await render(<EntryPage />);
    expect(shown(stillReading, 'suggestions-reading')).toHaveLength(1);
    expect(shown(stillReading, 'suggestions-ask')).toHaveLength(0);
    unmountAll();
    client = freshCache();

    server.on(LOOK, () => found(TASK));
    expect(card(await render(<EntryPage />), 's-task')).toContain('Call the plumber back');
    expect(server.sentTo(ASK)).toHaveLength(1);
  });

  it.each([
    ['somebody comes back to it', false],
    ["this page's own request is still out", true],
  ])('is checked every two seconds until there is a result: %s', async (_, asks) => {
    withCheckClock();
    server.on(LOOK, () => without(asks ? 'unread' : 'reading'));
    server.on(ASK, () => held<SuggestionsOut>().answer);
    const tree = await render(<EntryPage />);
    if (asks) await press(tree, 'suggestions-ask');
    server.on(LOOK, () => without('reading'));
    const before = server.sentTo(LOOK).length;

    await pass(1900);
    expect(server.sentTo(LOOK)).toHaveLength(before);
    await pass(100);
    expect(server.sentTo(LOOK)).toHaveLength(before + 1);
    expect(shown(tree, 'suggestions-reading')).toHaveLength(1);

    server.on(LOOK, () => found(TASK));
    await pass(2000);
    expect(card(tree, 's-task')).toContain('Call the plumber back');
    await pass(30_000);
    expect(server.sentTo(LOOK)).toHaveLength(before + 2);
  });

  it('is not checked on before anybody asked', async () => {
    withCheckClock();
    server.on(LOOK, () => without('unread'));
    await render(<EntryPage />);
    await pass(30_000);
    expect(server.sentTo(LOOK)).toHaveLength(1);
  });

  it('that failed on the server can be tried again', async () => {
    server.on(LOOK, () => without('failed'));
    server.on(ASK, () => found());
    const tree = await render(<EntryPage />);
    expect(section(tree)).toEqual([
      'AI suggestions',
      'It could not be read this time.',
      'Try again',
      WHAT_IS_SENT,
    ]);
    await press(tree, 'suggestions-ask');
    expect(section(tree)).toEqual([
      'AI suggestions',
      'AI found no task or variation in this entry.',
    ]);
  });

  it('without an answer says just that: it may have been read all the same', async () => {
    server.on(LOOK, () => without('unread'));
    server.on(ASK, () => Promise.reject(noSignal()));
    const tree = await render(<EntryPage />);
    server.on(LOOK, () => Promise.reject(noSignal()));
    await press(tree, 'suggestions-ask');
    expect(linesIn(tree, 'suggestions-failed')).toEqual(['No answer came back.']);
    expect(linesIn(tree, 'suggestions-ask')).toEqual(['Try again']);
  });

  it('tried again without an answer: the failure from before is not told again', async () => {
    server.on(LOOK, () => without('failed'));
    server.on(ASK, () => Promise.reject(noSignal()));
    const tree = await render(<EntryPage />);
    expect(linesIn(tree, 'suggestions-failed')).toEqual(['It could not be read this time.']);
    server.on(LOOK, () => Promise.reject(noSignal()));
    await press(tree, 'suggestions-ask');
    expect(linesIn(tree, 'suggestions-failed')).toEqual(['No answer came back.']);
    // The server is heard again, and it did fail.
    server.on(LOOK, () => without('failed'));
    await readAgain();
    expect(linesIn(tree, 'suggestions-failed')).toEqual(['It could not be read this time.']);
  });

  it('that failed is told while its own answer is still missing', async () => {
    withCheckClock();
    server.on(LOOK, () => without('unread'));
    server.on(ASK, () => held<SuggestionsOut>().answer);
    const tree = await render(<EntryPage />);
    await press(tree, 'suggestions-ask');
    server.on(LOOK, () => without('reading'));
    await pass(2000);
    server.on(LOOK, () => without('failed'));
    await pass(2000);
    expect(shown(tree, 'suggestions-reading')).toHaveLength(0);
    expect(linesIn(tree, 'suggestions-failed')).toEqual(['It could not be read this time.']);
  });

  it('that goes on although the connection was lost is waited for', async () => {
    server.on(LOOK, () => without('unread'));
    server.on(ASK, () => Promise.reject(noSignal()));
    const tree = await render(<EntryPage />);
    server.on(LOOK, () => without('reading'));
    await press(tree, 'suggestions-ask');
    expect(shown(tree, 'suggestions-reading')).toHaveLength(1);
    expect(shown(tree, 'suggestions-failed')).toHaveLength(0);
  });

  it('that the server refuses because the feature has ended leaves nothing', async () => {
    server.on(LOOK, () => without('unread'));
    server.on(ASK, () => Promise.reject(httpError(404, 'AI suggestions are not available')));
    const tree = await render(<EntryPage />);
    server.on(LOOK, () => OFF);
    await press(tree, 'suggestions-ask');
    expect(shown(tree, 'entry-suggestions')).toHaveLength(0);
  });

  it('is not offered for a text that is too long', async () => {
    server.on(LOOK, () => without('too_long'));
    const tree = await render(<EntryPage />);
    expect(section(tree)).toEqual([
      'AI suggestions',
      'This entry is too long. AI reads up to 4000 characters.',
    ]);
  });

  it('answers late: a decision made since then stays', async () => {
    server.on(LOOK, () => without('unread'));
    const late = held<SuggestionsOut>();
    server.on(ASK, () => late.answer);
    const tree = await render(<EntryPage />);
    await press(tree, 'suggestions-ask');
    server.on(LOOK, () => found({ ...TASK, status: 'dismissed' }));
    await readAgain();
    expect(card(tree, 's-task')).toContain('You said no. You can still add it.');
    late.give(found(TASK));
    await flush();
    expect(card(tree, 's-task')).toContain('You said no. You can still add it.');
  });

  it('has its result: a check that is still on its way takes nothing back', async () => {
    withCheckClock();
    server.on(LOOK, () => without('unread'));
    const reading = held<SuggestionsOut>();
    server.on(ASK, () => reading.answer);
    const tree = await render(<EntryPage />);
    await press(tree, 'suggestions-ask');
    const check = held<SuggestionsOut>();
    server.on(LOOK, () => check.answer);
    await pass(2000);

    reading.give(found(TASK));
    await flush();
    await press(tree, 'suggestion-edit:s-task');
    await type(tree, 's-task', 'Half typed');
    check.give(without('reading'));
    await flush();
    expect(shown(tree, 'suggestion-input:s-task')[0].props.value).toBe('Half typed');
  });

  it.each([
    ['may no longer be read', () => Promise.reject(httpError(404, 'Site log event not found'))],
    ['is no longer offered', () => OFF],
  ])('has its result, but the entry %s: nothing is shown', async (_, look) => {
    server.on(LOOK, () => without('unread'));
    const late = held<SuggestionsOut>();
    server.on(ASK, () => late.answer);
    const tree = await render(<EntryPage />);
    await press(tree, 'suggestions-ask');
    server.on(LOOK, look);
    await readAgain();
    late.give(found(TASK));
    await flush();
    expect(shown(tree, 'entry-suggestions')).toHaveLength(0);
    expect(JSON.stringify(client.getQueriesData({ queryKey: ['suggestions'] }))).not.toContain('plumber');
  });
});

describe('what was found', () => {
  it('flags come first, with the job, what the note says beside them, and what a flag is not', async () => {
    server.on(LOOK, () =>
      found(
        FACT,
        {
          ...TASK,
          wording: 'Call the plumber back on 2026-12-23',
          details: { ...NO_DETAILS, trade: 'plumber', when: '2026-12-23 morning' },
          dates_counted_from: '2026-12-22',
        },
        { ...FLAG, details: { ...NO_DETAILS, requester: 'client', location: 'upstairs bathroom' } },
      ),
    );
    const tree = await render(<EntryPage />);
    expect(linesIn(tree, 'suggestions-job')).toEqual(['Adding puts it on: Smith House']);
    expect(shown(tree, 'suggestion:').map((n) => n.props.testID)).toEqual([
      'suggestion:s-flag',
      'suggestion:s-task',
    ]);
    expect(card(tree, 's-flag')).toEqual([
      'Potential variation',
      'Client wants a wider window',
      'Asked by: client · Place: upstairs bathroom',
      'Add',
      'Edit',
      'No',
      'A flag means someone should check this. It is not client approval, not a price, and not approval to start work.',
    ]);
    expect(card(tree, 's-task')).toEqual([
      'Task',
      // Exactly what Add would save; only the line below it is dressed up.
      'Call the plumber back on 2026-12-23',
      'Trade: plumber · When: 23/12/2026 morning',
      'Dates are counted from 22/12/2026, the day of this entry.',
      'Add',
      'Edit',
      'No',
    ]);
  });

  it.each([
    ['no job', null, 'Adding puts it on no job: this entry has none.'],
    ['a job whose name is not known here', 'job-7', 'Adding puts it on this entry’s job.'],
  ])('says where it goes for an entry on %s', async (_, jobId, text) => {
    server.on(ENTRY, () => entry('e1', { job: jobId }));
    server.on(LOOK, () => found(TASK));
    const tree = await render(<EntryPage />);
    expect(linesIn(tree, 'suggestions-job')).toEqual([text.replace('’', "'")]);
  });

  it('plain facts are only shown: folded beside cards, open without any', async () => {
    server.on(LOOK, () => found(FACT, TASK));
    const withCards = await render(<EntryPage />);
    expect(shown(withCards, 'suggestion-fact:')).toHaveLength(0);
    expect(linesIn(withCards, 'suggestions-facts-toggle')).toEqual(['AI also read, view only: 1', 'Show']);
    await press(withCards, 'suggestions-facts-toggle');
    expect(linesIn(withCards, 'suggestion-fact:s-fact')).toEqual(['• Client visited in the afternoon']);
    expect(shown(withCards, 'suggestion-add:s-fact')).toHaveLength(0);

    unmountAll();
    client = freshCache();
    server.on(LOOK, () => found(FACT));
    const alone = await render(<EntryPage />);
    expect(section(alone)).toEqual([
      'AI suggestions',
      'AI found no task or variation in this entry.',
      'What AI read (view only):',
      '• Client visited in the afternoon',
    ]);
  });
});

describe('adding', () => {
  it('a task sends its wording and nothing else, and shows it in the list below', async () => {
    const details = { ...NO_DETAILS, person: 'Oscar', due: '2026-12-24' };
    server.on(LOOK, () => found({ ...TASK, details }, FLAG));
    server.on(ADD_TASK, () => {
      server.on(LOOK, () =>
        found({ ...TASK, status: 'accepted', final_wording: TASK.wording, record_id: 't-1' }, FLAG),
      );
      server.on(TASKS, () => [taskOut('t-1', TASK.wording)]);
      return taskOut('t-1', TASK.wording);
    });
    const tree = await render(<EntryPage />);
    await press(tree, 'suggestion-add:s-task');
    expect(server.sentTo(ADD_TASK)).toEqual([
      {
        create_client_id: 's-task',
        ai_candidate_id: 's-task',
        title: 'Call the plumber back',
        assignee_user_id: null,
        due_date: null,
      },
    ]);
    expect(card(tree, 's-task')).toEqual(['Task', 'Added', 'Call the plumber back', 'Open task']);
    expect(linesIn(tree, 'entry-task:t-1')).toContain('Call the plumber back');
    // The other one is still to be decided.
    expect(card(tree, 's-flag')).toContain('Add');

    await press(tree, 'suggestion-open:s-task');
    expect(mockPush).toHaveBeenCalledWith('/tasks/t-1');
  });

  it('a flag pins the version and the job on the screen', async () => {
    const seen = entry('e1', { job: 'job-2' });
    server.on(ENTRY, () => ({ ...seen, revision: { ...seen.revision, revision_no: 3 } }));
    server.on(LOOK, () => found(FLAG));
    server.on(ADD_FLAG, () => {
      server.on(LOOK, () =>
        found({ ...FLAG, status: 'accepted', final_wording: FLAG.wording, record_id: 'v-1' }),
      );
      return { potential_variation_id: 'v-1' };
    });
    const tree = await render(<EntryPage />);
    await press(tree, 'suggestion-add:s-flag');
    expect(server.sentTo(ADD_FLAG)).toEqual([
      {
        create_client_id: 's-flag',
        ai_candidate_id: 's-flag',
        title: 'Client wants a wider window',
        source_revision_no: 3,
        job_id: 'job-2',
      },
    ]);
    // Nothing is left to be added, so nothing says where it would go.
    expect(shown(tree, 'suggestions-job')).toHaveLength(0);
    await press(tree, 'suggestion-open:s-flag');
    expect(mockPush).toHaveBeenCalledWith('/potential-variations/v-1');
  });

  it('with another wording: edited in place, and not when it is empty or too long', async () => {
    server.on(LOOK, () => found(TASK));
    server.on(ADD_TASK, ({ title }) => {
      server.on(LOOK, () =>
        found({ ...TASK, status: 'accepted', final_wording: String(title), record_id: 't-1' }),
      );
      return taskOut('t-1', String(title));
    });
    const tree = await render(<EntryPage />);
    await press(tree, 'suggestion-edit:s-task');
    expect(shown(tree, 'suggestion-input:s-task')[0].props).toMatchObject({
      value: 'Call the plumber back',
      // Done closes the keyboard, which may lie over Add.
      submitBehavior: 'blurAndSubmit',
      returnKeyType: 'done',
    });
    expect(card(tree, 's-task')).toEqual([
      'Task',
      'Add saves only this text. Write the place or the day in here if you need it.',
      'Add',
      'Cancel',
    ]);

    await type(tree, 's-task', '   ');
    expect(shown(tree, 'suggestion-add:s-task')[0].props.disabled).toBe(true);
    await type(tree, 's-task', 'x'.repeat(201));
    expect(shown(tree, 'suggestion-add:s-task')[0].props.disabled).toBe(true);
    expect(card(tree, 's-task')).toContain('Keep it to 200 characters.');

    await type(tree, 's-task', ' Call the plumber back tomorrow ');
    await press(tree, 'suggestion-add:s-task');
    expect(server.sentTo(ADD_TASK).map((x) => x.title)).toEqual(['Call the plumber back tomorrow']);
    expect(card(tree, 's-task')).toContain('Call the plumber back tomorrow');
  });

  it('Cancel brings the suggested wording back', async () => {
    server.on(LOOK, () => found(TASK));
    const tree = await render(<EntryPage />);
    await press(tree, 'suggestion-edit:s-task');
    await type(tree, 's-task', 'Something else');
    await press(tree, 'suggestion-edit:s-task');
    expect(card(tree, 's-task')).toEqual(['Task', 'Call the plumber back', 'Add', 'Edit', 'No']);
  });

  it('one tap at a time: no button works while an answer is out', async () => {
    server.on(LOOK, () => found(TASK));
    const answer = held<unknown>();
    server.on(ADD_TASK, () => answer.answer);
    const tree = await render(<EntryPage />);
    await press(tree, 'suggestion-add:s-task');
    for (const button of ['add', 'edit', 'no']) {
      expect(shown(tree, `suggestion-${button}:s-task`)[0].props.disabled).toBe(true);
    }
  });
});

describe('saying no', () => {
  it('only greys the card: it can still be added', async () => {
    const no = { ...TASK, status: 'dismissed' as const };
    server.on(LOOK, () => found(TASK));
    server.on('POST /suggestions/s-task/dismiss', () => {
      server.on(LOOK, () => found(no));
      return found(no);
    });
    const tree = await render(<EntryPage />);
    await press(tree, 'suggestion-no:s-task');
    expect(card(tree, 's-task')).toEqual([
      'Task',
      'Call the plumber back',
      'You said no. You can still add it.',
      'Add',
      'Edit',
    ]);

    server.on(ADD_TASK, () => {
      server.on(LOOK, () =>
        found({ ...no, status: 'accepted', final_wording: no.wording, record_id: 't-1' }),
      );
      return taskOut('t-1', no.wording);
    });
    await press(tree, 'suggestion-add:s-task');
    expect(card(tree, 's-task')).toContain('Added');
  });

  it('without an answer, but saved: greyed, and no complaint', async () => {
    server.on(LOOK, () => found(TASK));
    server.on('POST /suggestions/s-task/dismiss', () => {
      server.on(LOOK, () => found({ ...TASK, status: 'dismissed' }));
      return Promise.reject(noSignal());
    });
    const tree = await render(<EntryPage />);
    await press(tree, 'suggestion-no:s-task');
    expect(card(tree, 's-task')).toContain('You said no. You can still add it.');
    expect(shown(tree, 'suggestion-problem:s-task')).toHaveLength(0);
  });

  it('without an answer is not taken for saved', async () => {
    server.on(LOOK, () => found(TASK));
    server.on('POST /suggestions/s-task/dismiss', () => Promise.reject(noSignal()));
    const tree = await render(<EntryPage />);
    await press(tree, 'suggestion-no:s-task');
    expect(linesIn(tree, 'suggestion-problem:s-task')).toEqual([
      'We could not confirm that this was saved. Try again.',
    ]);
    expect(card(tree, 's-task')).toContain('No');
  });

  it('answers late: another card that was added since then stays added', async () => {
    server.on(LOOK, () => found(TASK, FLAG));
    const late = held<SuggestionsOut>();
    server.on('POST /suggestions/s-flag/dismiss', () => late.answer);
    server.on(ADD_TASK, () => taskOut('t-1', TASK.wording));
    const tree = await render(<EntryPage />);
    await press(tree, 'suggestion-no:s-flag');
    server.on(LOOK, () => Promise.reject(noSignal()));
    await press(tree, 'suggestion-add:s-task');
    late.give(found(TASK, { ...FLAG, status: 'dismissed' }));
    await flush();
    expect(card(tree, 's-flag')).toContain('You said no. You can still add it.');
    expect(card(tree, 's-task')).toEqual(['Task', 'Added', 'Call the plumber back', 'Open task']);
  });
});

describe('when the answer to Add does not come', () => {
  const added = { ...TASK, status: 'accepted' as const, final_wording: TASK.wording, record_id: 't-1' };

  it('the server knows: it was added after all', async () => {
    server.on(LOOK, () => found(TASK));
    server.on(ADD_TASK, () => {
      server.on(LOOK, () => found(added));
      server.on(TASKS, () => [taskOut('t-1', TASK.wording)]);
      return Promise.reject(noSignal());
    });
    const tree = await render(<EntryPage />);
    await press(tree, 'suggestion-add:s-task');
    expect(card(tree, 's-task')).toEqual(['Task', 'Added', 'Call the plumber back', 'Open task']);
    expect(linesIn(tree, 'entry-task:t-1')).toContain('Call the plumber back');
  });

  it('nothing is said before the server has been asked', async () => {
    server.on(LOOK, () => found(TASK));
    server.on(ADD_TASK, () => Promise.reject(noSignal()));
    const tree = await render(<EntryPage />);
    const look = held<SuggestionsOut>();
    server.on(LOOK, () => look.answer);
    await press(tree, 'suggestion-add:s-task');
    expect(shown(tree, 'suggestion-problem:s-task')).toHaveLength(0);
    look.give(found(added));
    await flush();
    expect(card(tree, 's-task')).toContain('Added');
  });

  it.each([
    ['it says it was not', () => found(TASK)],
    ['it cannot be asked either', () => Promise.reject(noSignal())],
  ])('%s: adding again sends the very same request', async (_, look) => {
    server.on(LOOK, () => found(TASK));
    server.on(ADD_TASK, () => Promise.reject(noSignal()));
    const tree = await render(<EntryPage />);
    await press(tree, 'suggestion-edit:s-task');
    await type(tree, 's-task', 'Call the plumber on Friday');
    server.on(LOOK, look);
    await press(tree, 'suggestion-add:s-task');
    expect(linesIn(tree, 'suggestion-problem:s-task')).toEqual([
      'We could not confirm that this was saved. Try again.',
    ]);
    // What was typed is still there.
    await press(tree, 'suggestion-add:s-task');
    const [first, second] = server.sentTo(ADD_TASK);
    expect(first.title).toBe('Call the plumber on Friday');
    expect(second).toEqual(first);
  });
});

describe('when the answer to Add settles nothing', () => {
  // The card must not say "not added" about something that may be there.
  it.each([
    ['the server had a problem', 500, 'Internal Server Error'],
    ['the server was not reached behind its door', 503, null],
    ['the sign-in has run out', 401, 'Not authenticated'],
    ['it took too long', 408, null],
    ['too much at once', 429, null],
    ['it was sent before with another wording', 409, 'create_client_id reused with a different task'],
  ])('because %s', async (_, status, detail) => {
    server.on(LOOK, () => found(TASK));
    server.on(ADD_TASK, () => Promise.reject(httpError(status, detail ?? undefined)));
    const tree = await render(<EntryPage />);
    server.on(LOOK, () => Promise.reject(noSignal()));
    await press(tree, 'suggestion-add:s-task');
    expect(linesIn(tree, 'suggestion-problem:s-task')).toEqual([
      'We could not confirm that this was saved. Try again.',
    ]);
  });
});

describe('when Add is refused', () => {
  it('because the job has moved: the entry is read again and says so', async () => {
    server.on(LOOK, () => found(FLAG));
    server.on(ADD_FLAG, () => Promise.reject(httpError(409, 'job_changed: the entry is on another job')));
    const tree = await render(<EntryPage />);
    server.on(ENTRY, () => entry('e1', { job: 'job-2' }));
    await press(tree, 'suggestion-add:s-flag');
    expect(linesIn(tree, 'suggestions-job')).toEqual(['Adding puts it on: Lee Unit']);
    expect(linesIn(tree, 'suggestion-problem:s-flag')).toEqual([
      "The entry's job has just changed. Check the job, then add it.",
    ]);

    await press(tree, 'suggestion-add:s-flag');
    expect(server.sentTo(ADD_FLAG).map((x) => x.job_id)).toEqual(['job-1', 'job-2']);
  });

  it('because it was added already: the card shows what was saved', async () => {
    server.on(LOOK, () => found(TASK));
    server.on(ADD_TASK, () =>
      Promise.reject(httpError(409, 'create_client_id reused with a different task')),
    );
    const tree = await render(<EntryPage />);
    server.on(LOOK, () =>
      found({ ...TASK, status: 'accepted', final_wording: 'Ring the plumber', record_id: 't-1' }),
    );
    await press(tree, 'suggestion-add:s-task');
    expect(card(tree, 's-task')).toEqual(['Task', 'Added', 'Ring the plumber', 'Open task']);
  });

  it.each([
    [422, 'Title is too long'],
    [409, 'suggestion_unusable: the suggestion can no longer be used'],
  ])('for any other reason: not added (%i)', async (status, detail) => {
    server.on(LOOK, () => found(TASK));
    server.on(ADD_TASK, () => Promise.reject(httpError(status, detail)));
    const tree = await render(<EntryPage />);
    await press(tree, 'suggestion-add:s-task');
    expect(linesIn(tree, 'suggestion-problem:s-task')).toEqual([
      'Not added. Check the entry and try again.',
    ]);
  });
});

describe('what stays on the page', () => {
  it('a read that merely failed takes nothing away', async () => {
    server.on(LOOK, () => found(TASK));
    const tree = await render(<EntryPage />);
    await press(tree, 'suggestion-edit:s-task');
    await type(tree, 's-task', 'Half typed');
    server.on(LOOK, () => Promise.reject(noSignal()));
    await readAgain();
    expect(shown(tree, 'suggestion-input:s-task')[0].props.value).toBe('Half typed');
  });

  it('once the server says 404, no suggestion is left, and a failed read brings none back', async () => {
    server.on(LOOK, () => found(TASK, FACT));
    const tree = await render(<EntryPage />);
    expect(card(tree, 's-task')).toContain('Call the plumber back');
    server.on(LOOK, () => Promise.reject(httpError(404, 'Site log event not found')));
    await readAgain();
    expect(shown(tree, 'entry-suggestions')).toHaveLength(0);
    server.on(LOOK, () => Promise.reject(noSignal()));
    await readAgain();
    expect(shown(tree, 'entry-suggestions')).toHaveLength(0);
    expect(JSON.stringify(client.getQueriesData({ queryKey: ['suggestions'] }))).not.toContain('plumber');
  });

  it('a first read that failed can be repeated', async () => {
    server.on(LOOK, () => Promise.reject(noSignal()));
    const tree = await render(<EntryPage />);
    const couldNotLoad = ['AI suggestions', 'Could not load the AI suggestions.', 'Retry'];
    expect(section(tree)).toEqual(couldNotLoad);
    const second = held<SuggestionsOut>();
    server.on(LOOK, () => second.answer);
    await press(tree, 'suggestions-reload');
    expect(section(tree)).toEqual(couldNotLoad);
    second.give(without('unread'));
    await flush();
    expect(shown(tree, 'suggestions-ask')).toHaveLength(1);
  });

  it.each([
    ['a reading', 'suggestions-ask', without('unread')],
    ['a No', 'suggestion-no:s-task', found(TASK)],
  ])('nothing of the answer to %s that arrives under another account', async (_, button, before) => {
    server.on(LOOK, () => before);
    const late = held<SuggestionsOut>();
    server.on(ASK, () => late.answer);
    server.on('POST /suggestions/s-task/dismiss', () => late.answer);
    const tree = await render(<EntryPage />);
    await press(tree, button);
    // What signing out does to the cache (src/store/session.ts).
    server.on(LOOK, () => Promise.reject(noSignal()));
    act(() => useAuthStore.setState({ sessionNonce: 2 }));
    client.clear();
    // The next person has the same entry open, and nothing was read for them.
    client.setQueryData(['suggestions', 'e1', 1], without('unread'));
    const cancel = jest.spyOn(client, 'cancelQueries');
    late.give(found(TASK));
    await flush();
    expect(JSON.stringify(client.getQueriesData({ queryKey: ['suggestions'] }))).not.toContain('plumber');
    // Nor is a look of theirs called off.
    expect(cancel).not.toHaveBeenCalled();
  });

  it('nor when the account changes at the very last moment', async () => {
    server.on(LOOK, () => without('unread'));
    server.on(ASK, () => found(TASK));
    const tree = await render(<EntryPage />);
    jest.spyOn(client, 'cancelQueries').mockImplementation(async () => {
      useAuthStore.setState({ sessionNonce: 2 });
    });
    await press(tree, 'suggestions-ask');
    expect(JSON.stringify(client.getQueriesData({ queryKey: ['suggestions'] }))).not.toContain('plumber');
  });
});

it('says it in Chinese as well', async () => {
  await setLanguage('zh');
  server.on(LOOK, () => found({ ...FLAG, wording: '客户想把二楼浴室的窗改大' }));
  const tree = await render(<EntryPage />);
  expect(shown(tree, 'entry-suggestions').flatMap(linesOf)).toEqual([
    'AI 建议',
    '加入后归到：Smith House',
    '潜在变更',
    '客户想把二楼浴室的窗改大',
    '加入',
    '修改',
    '不要',
    '这只是提醒核对：不代表客户已批准、可以收费或可以开工。',
  ]);
});