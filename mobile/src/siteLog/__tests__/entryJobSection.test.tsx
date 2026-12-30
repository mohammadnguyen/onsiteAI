/**
 * An entry's job, on the entry's page (DEC-SITELOG-JOB-001): who may choose or
 * move it, and what the page says when the answer does not come.
 *
 * The real section, request functions, query cache and words, reading the
 * entry the way its page does; only the server is the test's.
 */
import { act, type ReactTestRenderer } from 'react-test-renderer';
import React from 'react';
import { useQuery, type QueryClient } from '@tanstack/react-query';

const mockNavigate = jest.fn();
jest.mock('expo-router', () => ({
  router: { navigate: (...a: unknown[]) => mockNavigate(...a) },
}));
jest.mock('../../api/client', () => require('./support/fakeServer'));

import { getEvent } from '../../api/siteLog';
import { initI18n, setLanguage } from '../../i18n';
import { useAuthStore } from '../../store/auth';
import { EntryJobSection } from '../EntryJobSection';
import { held, httpError, noSignal, server } from './support/fakeServer';
import {
  ADMIN,
  OTHER,
  WORKER,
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
const ASSIGN = 'POST /site-log-events/e1/assign-job';
const MOVE = 'POST /site-log-events/e1/relink-job';
const EVENT_KEY = ['site-log', 'event', 'e1'];

function EntryPage() {
  const q = useQuery({ queryKey: EVENT_KEY, queryFn: () => getEvent('e1') });
  return q.data ? <EntryJobSection event={q.data} /> : null;
}

let client: QueryClient;

beforeAll(async () => {
  await initI18n();
});

beforeEach(async () => {
  jest.clearAllMocks();
  server.reset();
  client = freshCache();
  await setLanguage('en');
  server.on('GET /jobs', () => [
    job('job-1', 'Smith House'),
    job('job-2', 'Lee Unit'),
    job('job-3', 'Park Shed'),
    job('job-9', 'Old Shop', 'completed'),
  ]);
});

afterEach(unmountAll);

/** Open the picker and tap a job. */
async function choose(tree: ReactTestRenderer, jobId: string): Promise<void> {
  await press(tree, 'entry-job-pick');
  await press(tree, `job-picker-row-${jobId}`);
}

async function type(tree: ReactTestRenderer, text: string): Promise<void> {
  await act(async () => {
    shown(tree, 'entry-job-reason')[0].props.onChangeText(text);
  });
}

/** The page reads the entry again, as it does when the app comes back. */
async function readAgain(): Promise<void> {
  void client.invalidateQueries({ queryKey: EVENT_KEY });
  await flush();
}

/** The job as the page names it. */
const jobLine = (tree: ReactTestRenderer) => [
  ...linesIn(tree, 'entry-job-open'),
  ...linesIn(tree, 'entry-job-no-name'),
];

describe('what the page says', () => {
  it('names the job, and opens it', async () => {
    signIn(WORKER);
    server.on(READ, () => entry('e1', { by: WORKER }));
    const tree = await render(<EntryPage />);
    expect(jobLine(tree)).toEqual(['Job: Smith House']);
    await press(tree, 'entry-job-open');
    expect(mockNavigate).toHaveBeenCalledWith('/jobs/job-1');
  });

  it('while the job’s name is not known, says only that there is one', async () => {
    signIn(WORKER);
    server.on('GET /jobs', () => Promise.reject(noSignal()));
    server.on(READ, () => entry('e1', { by: WORKER }));
    const tree = await render(<EntryPage />);
    expect(jobLine(tree)).toEqual(['Linked to a job']);
    expect(shown(tree, 'entry-job-open')).toHaveLength(0);
    // This reader has nothing to choose, so there is nothing to explain.
    expect(shown(tree, 'entry-job-jobs-failed')).toHaveLength(0);
  });

  it('names the writer only when it was somebody else, and only when the server said who', async () => {
    signIn(ADMIN);
    server.on(READ, () => entry('e1', { by: OTHER }));
    const others = await render(<EntryPage />);
    expect(linesIn(others, 'entry-author')).toEqual(['Written by Oscar Other']);

    for (const answer of [entry('e1', { by: ADMIN }), unnamed(entry('e1', { by: OTHER }))]) {
      unmountAll();
      client = freshCache();
      server.on(READ, () => answer);
      // eslint-disable-next-line no-await-in-loop
      const tree = await render(<EntryPage />);
      expect(jobLine(tree)).toEqual(['Job: Smith House']);
      expect(shown(tree, 'entry-author')).toHaveLength(0);
    }
  });
});

describe('who may choose the job', () => {
  it.each([
    ['a worker, their own entry without a job', WORKER, WORKER, null, ['Set job']],
    ['a worker, their own entry that has one', WORKER, WORKER, 'job-1', []],
    ['a worker, somebody else’s entry without a job', WORKER, OTHER, null, []],
    ['the admin, anybody’s entry without a job', ADMIN, OTHER, null, ['Set job']],
    ['the admin, anybody’s entry that has one', ADMIN, OTHER, 'job-1', ['Change job']],
  ])('%s', async (_, reader, writer, jobId, offered) => {
    signIn(reader);
    server.on(READ, () => entry('e1', { by: writer, job: jobId }));
    const tree = await render(<EntryPage />);
    expect(linesIn(tree, 'entry-job-pick')).toEqual(offered);
    // Said before the choice, not after it.
    expect(linesIn(tree, 'entry-job-hint')).toEqual(
      offered[0] === 'Set job' ? ['Once a job is set, only an admin can change it.'] : [],
    );
  });

  it('nobody, once the entry was withdrawn', async () => {
    signIn(ADMIN);
    server.on(READ, () => entry('e1', { by: ADMIN, job: null, withdrawn: true }));
    const tree = await render(<EntryPage />);
    expect(shown(tree, 'entry-job-pick')).toHaveLength(0);
  });

  it('nobody before the jobs are here, and then only active ones', async () => {
    signIn(WORKER);
    const jobs = held<unknown>();
    server.on('GET /jobs', () => jobs.answer);
    server.on(READ, () => entry('e1', { job: null }));
    const tree = await render(<EntryPage />);
    expect(shown(tree, 'entry-job-pick')[0].props.disabled).toBe(true);

    jobs.give([job('job-1', 'Smith House'), job('job-9', 'Old Shop', 'completed')]);
    await flush();
    await press(tree, 'entry-job-pick');
    expect(shown(tree, 'job-picker-row-').map((n) => n.props.testID)).toEqual([
      'job-picker-row-job-1',
    ]);
  });

  it('nobody while the jobs cannot be read: it says so, and reads them again', async () => {
    signIn(WORKER);
    server.on('GET /jobs', () => Promise.reject(noSignal()));
    server.on(READ, () => entry('e1', { job: null }));
    const tree = await render(<EntryPage />);
    expect(shown(tree, 'entry-job-pick')[0].props.disabled).toBe(true);
    expect(linesIn(tree, 'entry-job-jobs-failed')).toEqual([
      'Could not load your jobs, so none can be chosen yet.',
      'Retry',
    ]);

    server.on('GET /jobs', () => [job('job-1', 'Smith House')]);
    await press(tree, 'entry-job-jobs-retry');
    expect(shown(tree, 'entry-job-jobs-failed')).toHaveLength(0);
    await press(tree, 'entry-job-pick');
    expect(shown(tree, 'job-picker-row-job-1')).toHaveLength(1);
  });
});

describe('putting an entry on a job', () => {
  beforeEach(() => {
    signIn(ADMIN);
    server.on(READ, () => entry('e1', { by: OTHER, job: null }));
  });
  const saved = (jobId: string) => {
    server.on(READ, () => entry('e1', { by: OTHER, job: jobId }));
    // The server does not name the writer in this answer.
    return unnamed(entry('e1', { by: OTHER, job: jobId }));
  };

  it('shows the job, keeps the writer, and reads every list again', async () => {
    const lists = [
      ['site-log', 'mine'],
      ['site-log', 'job', 'job-1'],
      ['site-log', 'latest-per-job'],
      ['site-log', 'without-job'],
      ['tasks', 'event', 'e1'],
      ['potential-variations', 'event', 'e1'],
    ];
    for (const key of lists) client.setQueryData(key, []);
    const tree = await render(<EntryPage />);
    server.on(ASSIGN, () => {
      const answer = saved('job-2');
      // The page's own second read never comes: what it shows is the answer.
      server.on(READ, () => held().answer);
      return answer;
    });

    await choose(tree, 'job-2');
    expect(server.sentTo(ASSIGN)).toEqual([{ job_id: 'job-2' }]);
    expect(jobLine(tree)).toEqual(['Job: Lee Unit']);
    expect(linesIn(tree, 'entry-author')).toEqual(['Written by Oscar Other']);
    expect(shown(tree, 'entry-job-message')).toHaveLength(0);
    for (const key of lists) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it('leaves nothing to tap while it is on its way', async () => {
    const answer = held<unknown>();
    server.on(ASSIGN, () => answer.answer);
    const tree = await render(<EntryPage />);
    await choose(tree, 'job-2');
    expect(shown(tree, 'job-picker-row-')).toHaveLength(0);
    expect(shown(tree, 'entry-job-pick')).toHaveLength(0);
    expect(shown(tree, 'entry-job-saving')).toHaveLength(1);
    answer.give(saved('job-2'));
    await flush();
    expect(shown(tree, 'entry-job-saving')).toHaveLength(0);
    expect(server.sentTo(ASSIGN)).toHaveLength(1);
  });

  it.each([
    ['the answer is lost', noSignal()],
    ['the server fails after saving', httpError(500)],
    ['the server is busy', httpError(429)],
    ['the session ran out', httpError(401)],
    ['an earlier try had worked', httpError(409)],
  ])('it was saved, but %s: the page finds out and says nothing went wrong', async (_, failure) => {
    const tree = await render(<EntryPage />);
    server.on(ASSIGN, () => {
      saved('job-2');
      throw failure;
    });
    await choose(tree, 'job-2');
    expect(jobLine(tree)).toEqual(['Job: Lee Unit']);
    expect(shown(tree, 'entry-job-message')).toHaveLength(0);
  });

  it.each([
    ['the entry can be read, and has no job', () => entry('e1', { by: OTHER, job: null })],
    ['the entry cannot be read either', () => Promise.reject(noSignal())],
  ])('no answer, and %s: it says so, and choosing again works', async (_, second) => {
    const tree = await render(<EntryPage />);
    server.on(ASSIGN, () => Promise.reject(noSignal()));
    server.on(READ, second);
    await choose(tree, 'job-2');
    expect(jobLine(tree)).toEqual(['Not linked to a job']);
    expect(linesIn(tree, 'entry-job-message')).toEqual([
      'We could not confirm that this was saved. Try again.',
    ]);

    server.on(ASSIGN, () => saved('job-2'));
    await choose(tree, 'job-2');
    expect(jobLine(tree)).toEqual(['Job: Lee Unit']);
    expect(shown(tree, 'entry-job-message')).toHaveLength(0);
  });

  it.each([401, 408, 409, 429, 500])(
    'HTTP %i judges nothing: not confirmed, never "not saved"',
    async (status) => {
      const tree = await render(<EntryPage />);
      server.on(ASSIGN, () => Promise.reject(httpError(status)));
      await choose(tree, 'job-2');
      expect(linesIn(tree, 'entry-job-message')).toEqual([
        'We could not confirm that this was saved. Try again.',
      ]);
    },
  );

  it('not confirmed at first, then a later read shows it had worked: nothing left to say', async () => {
    const tree = await render(<EntryPage />);
    server.on(ASSIGN, () => Promise.reject(noSignal()));
    server.on(READ, () => Promise.reject(noSignal()));
    await choose(tree, 'job-2');
    expect(shown(tree, 'entry-job-message')).toHaveLength(1);

    saved('job-2');
    await readAgain();
    expect(jobLine(tree)).toEqual(['Job: Lee Unit']);
    expect(shown(tree, 'entry-job-message')).toHaveLength(0);
  });

  it('not confirmed, and since then on a third job: a worker is not told to try again', async () => {
    signIn(WORKER);
    server.on(READ, () => entry('e1', { job: null }));
    const tree = await render(<EntryPage />);
    server.on(ASSIGN, () => Promise.reject(noSignal()));
    server.on(READ, () => Promise.reject(noSignal()));
    await choose(tree, 'job-2');
    expect(linesIn(tree, 'entry-job-message')).toEqual([
      'We could not confirm that this was saved. Try again.',
    ]);

    server.on(READ, () => entry('e1', { job: 'job-3' }));
    await readAgain();
    expect(jobLine(tree)).toEqual(['Job: Park Shed']);
    // Nothing to try again with.
    expect(shown(tree, 'entry-job-pick')).toHaveLength(0);
    expect(linesIn(tree, 'entry-job-message')).toEqual(['This entry is already on another job.']);
  });

  it('the page knew that it had worked before the change was given up on: nothing to say', async () => {
    const tree = await render(<EntryPage />);
    const answer = held<unknown>();
    server.on(ASSIGN, () => answer.answer);
    await choose(tree, 'job-2');
    saved('job-2');
    await readAgain();
    server.on(READ, () => Promise.reject(noSignal()));
    answer.fail(noSignal());
    await flush();
    expect(jobLine(tree)).toEqual(['Job: Lee Unit']);
    expect(shown(tree, 'entry-job-message')).toHaveLength(0);
  });

  it('somebody else had put it on another job: shows that job, and says so', async () => {
    const tree = await render(<EntryPage />);
    server.on(ASSIGN, () => {
      saved('job-1');
      throw httpError(409);
    });
    await choose(tree, 'job-2');
    expect(jobLine(tree)).toEqual(['Job: Smith House']);
    expect(linesIn(tree, 'entry-job-message')).toEqual(['This entry is already on another job.']);
  });

  it('refused (the job was archived meanwhile): says so, and no longer offers that job', async () => {
    const tree = await render(<EntryPage />);
    server.on(ASSIGN, () => Promise.reject(httpError(422, 'Job is completed')));
    server.on('GET /jobs', () => [
      job('job-1', 'Smith House'),
      job('job-2', 'Lee Unit', 'completed'),
    ]);
    await choose(tree, 'job-2');
    expect(jobLine(tree)).toEqual(['Not linked to a job']);
    expect(linesIn(tree, 'entry-job-message')[0]).toMatch(/^Not saved\./);
    await press(tree, 'entry-job-pick');
    expect(shown(tree, 'job-picker-row-job-1')).toHaveLength(1);
    expect(shown(tree, 'job-picker-row-job-2')).toHaveLength(0);
  });

  it('a read that left before the change does not put the old job back', async () => {
    const tree = await render(<EntryPage />);
    const early = held<unknown>();
    server.on(READ, () => early.answer);
    void client.invalidateQueries({ queryKey: EVENT_KEY });
    server.on(ASSIGN, () => saved('job-2'));
    await choose(tree, 'job-2');
    early.give(entry('e1', { by: OTHER, job: null }));
    await flush();
    expect(jobLine(tree)).toEqual(['Job: Lee Unit']);
  });

  it.each([
    ['the answer', (give: () => void) => give()],
    ['the failure', (_: () => void, fail: () => void) => fail()],
  ])('another account signed in before %s came: nothing of it is kept', async (_, settle) => {
    const tree = await render(<EntryPage />);
    const answer = held<unknown>();
    server.on(ASSIGN, () => answer.answer);
    await choose(tree, 'job-2');
    act(() => useAuthStore.setState({ sessionNonce: 2 }));
    const reads = server.sentTo(READ).length;
    settle(
      () => answer.give(saved('job-2')),
      () => answer.fail(noSignal()),
    );
    await flush();
    expect(client.getQueryData<{ job_id: string | null }>(EVENT_KEY)?.job_id).toBeNull();
    expect(server.sentTo(READ)).toHaveLength(reads);
    expect(shown(tree, 'entry-job-message')).toHaveLength(0);
  });
});

describe('moving an entry to another job', () => {
  beforeEach(() => {
    signIn(ADMIN);
    server.on(READ, () => entry('e1', { by: OTHER, job: 'job-1' }));
  });

  it('asks why first, and sends the reason with it', async () => {
    const tree = await render(<EntryPage />);
    await choose(tree, 'job-2');
    expect(server.sentTo(MOVE)).toHaveLength(0);
    expect(linesIn(tree, 'entry-job-confirm-box')[0]).toBe('Move this entry to Lee Unit? Say why.');
    await type(tree, '   ');
    expect(shown(tree, 'entry-job-confirm')[0].props.disabled).toBe(true);

    await type(tree, '  Wrong site picked ');
    server.on(MOVE, () => {
      server.on(READ, () => entry('e1', { by: OTHER, job: 'job-2' }));
      return unnamed(entry('e1', { by: OTHER, job: 'job-2' }));
    });
    await press(tree, 'entry-job-confirm');
    expect(server.sentTo(MOVE)).toEqual([{ job_id: 'job-2', reason: 'Wrong site picked' }]);
    expect(server.sentTo(ASSIGN)).toHaveLength(0);
    expect(jobLine(tree)).toEqual(['Job: Lee Unit']);
    expect(shown(tree, 'entry-job-confirm-box')).toHaveLength(0);
  });

  it('an answer that is older than what the page knows brings the job only', async () => {
    const tree = await render(<EntryPage />);
    const answer = held<unknown>();
    server.on(MOVE, () => answer.answer);
    await choose(tree, 'job-2');
    await type(tree, 'Wrong site picked');
    await press(tree, 'entry-job-confirm');
    const withdrawn = entry('e1', { by: OTHER, job: 'job-1', version: 2, withdrawn: true });
    server.on(READ, () => withdrawn);
    await readAgain();
    server.on(READ, () => held().answer);
    answer.give(unnamed(entry('e1', { by: OTHER, job: 'job-2' })));
    await flush();
    expect(jobLine(tree)).toEqual(['Job: Lee Unit']);
    expect(client.getQueryData(EVENT_KEY)).toEqual({ ...withdrawn, job_id: 'job-2' });
  });

  it('can be left again, and choosing the job it is on does nothing', async () => {
    const tree = await render(<EntryPage />);
    await choose(tree, 'job-2');
    await press(tree, 'entry-job-cancel');
    expect(shown(tree, 'entry-job-confirm-box')).toHaveLength(0);
    await choose(tree, 'job-1');
    expect(shown(tree, 'entry-job-confirm-box')).toHaveLength(0);
    expect(server.sentTo(MOVE)).toHaveLength(0);
  });

  it('without an answer the reason stays, and a second try is recognised as done', async () => {
    const tree = await render(<EntryPage />);
    await choose(tree, 'job-2');
    await type(tree, 'Wrong site picked');
    server.on(MOVE, () => Promise.reject(noSignal()));
    await press(tree, 'entry-job-confirm');
    // Still on its old job as far as anybody can tell - and not "on another
    // job", which is where it was to begin with.
    expect(jobLine(tree)).toEqual(['Job: Smith House']);
    expect(linesIn(tree, 'entry-job-message')).toEqual([
      'We could not confirm that this was saved. Try again.',
    ]);
    expect(shown(tree, 'entry-job-reason')[0].props.value).toBe('Wrong site picked');

    server.on(MOVE, () => {
      const looked = [entry('e1', { by: OTHER, job: 'job-2' })];
      // The page's own second read never comes: what it shows is what that
      // one look found out.
      server.on(READ, () => looked.shift() ?? held().answer);
      throw httpError(409, 'Event is already linked to this job');
    });
    await press(tree, 'entry-job-confirm');
    expect(jobLine(tree)).toEqual(['Job: Lee Unit']);
    expect(shown(tree, 'entry-job-confirm-box')).toHaveLength(0);
    expect(shown(tree, 'entry-job-message')).toHaveLength(0);
  });

  it('without an answer, a later read that shows the move ends the question', async () => {
    const tree = await render(<EntryPage />);
    await choose(tree, 'job-2');
    await type(tree, 'Wrong site picked');
    server.on(MOVE, () => Promise.reject(noSignal()));
    await press(tree, 'entry-job-confirm');
    expect(shown(tree, 'entry-job-confirm-box')).toHaveLength(1);
    expect(shown(tree, 'entry-job-message')).toHaveLength(1);

    server.on(READ, () => entry('e1', { by: OTHER, job: 'job-2' }));
    await readAgain();
    expect(jobLine(tree)).toEqual(['Job: Lee Unit']);
    expect(shown(tree, 'entry-job-confirm-box')).toHaveLength(0);
    expect(shown(tree, 'entry-job-message')).toHaveLength(0);

    // Ended, not hidden: it does not come back when the entry moves on.
    server.on(READ, () => entry('e1', { by: OTHER, job: 'job-3' }));
    await readAgain();
    expect(jobLine(tree)).toEqual(['Job: Park Shed']);
    expect(shown(tree, 'entry-job-confirm-box')).toHaveLength(0);
    expect(shown(tree, 'entry-job-message')).toHaveLength(0);
  });

  it('left without an answer: it may have worked all the same, and the page keeps saying so', async () => {
    const tree = await render(<EntryPage />);
    await choose(tree, 'job-2');
    await type(tree, 'Wrong site picked');
    server.on(MOVE, () => Promise.reject(noSignal()));
    await press(tree, 'entry-job-confirm');
    await press(tree, 'entry-job-cancel');
    expect(shown(tree, 'entry-job-confirm-box')).toHaveLength(0);
    expect(jobLine(tree)).toEqual(['Job: Smith House']);
    expect(linesIn(tree, 'entry-job-message')).toEqual([
      'We could not confirm that this was saved. Try again.',
    ]);

    server.on(READ, () => entry('e1', { by: OTHER, job: 'job-2' }));
    await readAgain();
    expect(jobLine(tree)).toEqual(['Job: Lee Unit']);
    expect(shown(tree, 'entry-job-message')).toHaveLength(0);
  });

  it('what became of one choice is not said about the next, nor a refusal once it was left', async () => {
    const tree = await render(<EntryPage />);
    server.on(MOVE, () => Promise.reject(httpError(422, 'Job is completed')));
    await choose(tree, 'job-2');
    await type(tree, 'Wrong site picked');
    await press(tree, 'entry-job-confirm');
    expect(linesIn(tree, 'entry-job-message')[0]).toMatch(/^Not saved\./);

    await choose(tree, 'job-3');
    expect(linesIn(tree, 'entry-job-confirm-box')[0]).toBe('Move this entry to Park Shed? Say why.');
    expect(shown(tree, 'entry-job-message')).toHaveLength(0);

    await press(tree, 'entry-job-confirm');
    expect(shown(tree, 'entry-job-message')).toHaveLength(1);
    await press(tree, 'entry-job-cancel');
    expect(shown(tree, 'entry-job-confirm-box')).toHaveLength(0);
    expect(shown(tree, 'entry-job-message')).toHaveLength(0);
  });
});
