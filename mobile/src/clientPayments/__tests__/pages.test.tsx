/**
 * The pages that show client payments (DEC-CLIENT-PAY-001): a Job's list, the
 * list over all Jobs, and one payment with what was recorded about it.
 *
 * The real pages, request functions, query cache and words; only the server
 * is the test's. Lives under src/ because a file under app/ is a route.
 */
import { act, type ReactTestRenderer } from 'react-test-renderer';
import React from 'react';
import { ScrollView } from 'react-native';
import type { QueryClient } from '@tanstack/react-query';

const mockRouter = {
  navigate: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(),
  canGoBack: () => true,
};
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  get router() {
    return mockRouter;
  },
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  useFocusEffect: () => undefined,
}));
type Question = { title: string; body: string; confirmLabel: string; onConfirm: () => void };
const mockAsk = jest.fn<void, [Question]>();
jest.mock('../../siteLog/dialogs', () => ({
  confirmDestructive: (question: Question) => mockAsk(question),
}));
jest.mock('react-native-safe-area-context', () => {
  const actual = jest.requireActual('react-native-safe-area-context');
  return { ...actual, SafeAreaView: ({ children }: { children: unknown }) => children };
});
jest.mock('../../api/client', () => require('../../siteLog/__tests__/support/fakeServer'));

import type { ClientPayment } from '../../api/clientPayments';
import { initI18n, setLanguage } from '../../i18n';
import { held, httpError, noSignal, server } from '../../siteLog/__tests__/support/fakeServer';
import {
  ADMIN,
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
} from '../../siteLog/__tests__/support/screens';
import AllJobsScreen from '../../../app/client-payments/index';
import PaymentScreen from '../../../app/client-payments/[id]/index';
import JobPaymentsScreen from '../../../app/jobs/[id]/payments';
import { withSums } from '../queries';
import { day, payment, receipt, shortDay, takenBack } from './support';

const JOB = 'GET /jobs/job-1';
const LIST = 'GET /jobs/job-1/client-payments';
const OPEN = 'GET /client-payments';
const ONE = 'GET /client-payments/p1';

const GONE = () => Promise.reject(httpError(404, 'payment_not_found: not on the list any more'));
const NO_SIGNAL = () => Promise.reject(noSignal());

let client: QueryClient;

beforeAll(async () => {
  await initI18n();
});

beforeEach(async () => {
  jest.clearAllMocks();
  mockParams = { id: 'job-1' };
  server.reset();
  client = freshCache();
  await setLanguage('en');
  signIn(ADMIN);
  server.on(JOB, () => ({
    ...job('job-1', 'Smith House'),
    contract_value_ex_gst: '100000.00',
    gst_mode: 'inclusive',
  }));
});

afterEach(unmountAll);

const words = (tree: ReactTestRenderer) => linesOf(tree.root).join('\n');
const row = (tree: ReactTestRenderer, id: string) => linesIn(tree, `payment:${id}`);
const buttons = (tree: ReactTestRenderer) =>
  shown(tree, 'payment-').map((n) => String(n.props.testID)).filter((id) => id.includes(':'));

async function pullDown(tree: ReactTestRenderer): Promise<void> {
  await act(async () => {
    tree.root.findByType(ScrollView).props.refreshControl.props.onRefresh();
  });
  await flush();
}

const DEPOSIT = payment('p1', {
  name: 'Deposit',
  amount: '11000.00',
  asked_on: day(-60),
  due_on: day(-53),
  receipts: [receipt('r1', '11000.00', day(-58))],
});
const FRAME = payment('p2', { asked_on: day(-17), due_on: day(-9) });
const LOCK_UP = payment('p3', { name: 'Lock-up', expected_on: day(20) });
const FIT_OUT = payment('p4', { name: 'Fit-out', amount: '44000.00' });

describe('the payments of a Job', () => {
  it('stand in the order they were typed in, below how far they are', async () => {
    server.on(LIST, () => withSums([DEPOSIT, FRAME, LOCK_UP, FIT_OUT]));
    const tree = await render(<JobPaymentsScreen />);
    expect(words(tree)).toContain('Smith House');
    expect(words(tree)).toContain('Contract value, including GST');
    expect(linesIn(tree, 'plan-amount')).toEqual(['$110,000']);
    // The two figures, and no word about whether they agree.
    expect(linesIn(tree, 'plan-sum')).toEqual(['This list adds up to $110,000']);
    expect(linesIn(tree, 'figure:')).toEqual(['$11,000', '$27,500', '$71,500']);

    expect(idsOf(shown(tree, 'payment:'))).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(row(tree, 'p1')).toEqual(['Deposit', `Received ${shortDay(-58)}`, '$11,000', 'Received']);
    expect(row(tree, 'p2')).toEqual([
      'Frame',
      `Asked ${shortDay(-17)}, due ${shortDay(-9)}`,
      '$27,500',
      '9 days overdue',
    ]);
    expect(row(tree, 'p3')).toEqual(['Lock-up', `Expected ${shortDay(20)}`, '$27,500']);
    expect(row(tree, 'p4')).toEqual(['Fit-out', 'No day set', '$44,000']);
    // What may come next: the money asked for, and the next one to ask for.
    expect(buttons(tree)).toEqual(['payment-receive:p2', 'payment-ask:p3']);
  });

  it('open what they are about, and a tap records nothing', async () => {
    server.on(LIST, () => withSums([FRAME, LOCK_UP]));
    const tree = await render(<JobPaymentsScreen />);
    await press(tree, 'payment:p2');
    await press(tree, 'payment-receive:p2');
    await press(tree, 'payment-ask:p3');
    await press(tree, 'plan-add');
    await press(tree, 'plan-all-jobs');
    expect(mockRouter.navigate.mock.calls.flat()).toEqual([
      '/client-payments/p2',
      '/client-payments/p2/receive',
      '/client-payments/p3/ask',
      '/client-payments/new?jobId=job-1',
      '/client-payments',
    ]);
    expect(server.sentTo('POST /client-payments/p2/receipts')).toEqual([]);
    expect(server.sentTo('POST /client-payments/p3/ask')).toEqual([]);
  });

  it('are asked about from the expected day on, whichever comes first in the list', async () => {
    const today = payment('p5', { name: 'Extra work', amount: '1200.50', expected_on: day(0) });
    server.on(LIST, () => withSums([LOCK_UP, today]));
    const tree = await render(<JobPaymentsScreen />);
    expect(row(tree, 'p5')).toEqual([
      'Extra work',
      'Expected today',
      'Can you ask for it yet?',
      '$1,200.50',
    ]);
    expect(buttons(tree)).toEqual(['payment-ask:p3', 'payment-postpone:p5', 'payment-ask:p5']);
  });

  it('say how much of one has arrived, and in how many parts', async () => {
    server.on(LIST, () =>
      withSums([
        payment('p1', {
          receipts: [receipt('r1', '20000.00', day(-8)), receipt('r2', '7500.00', day(-2))],
        }),
        payment('p2', {
          asked_on: day(-3),
          due_on: day(0),
          receipts: [
            receipt('r3', '10000.00', day(-1)),
            takenBack(receipt('r4', '10000.00', day(-1))),
          ],
        }),
      ]),
    );
    const tree = await render(<JobPaymentsScreen />);
    expect(row(tree, 'p1')[1]).toBe(`Received in 2 parts, the last on ${shortDay(-2)}`);
    expect(row(tree, 'p2')).toEqual([
      'Frame',
      `Asked ${shortDay(-3)}, due ${shortDay(0)}`,
      '$10,000 received, $17,500 to come',
      '$27,500',
    ]);
  });

  it('stand next to the contract, or alone where there is none', async () => {
    server.on(LIST, () => withSums([FRAME]));
    const tree = await render(<JobPaymentsScreen />);
    expect(linesIn(tree, 'plan-sum')).toEqual(['This list adds up to $27,500']);

    server.on(JOB, () => ({ ...job('job-1', 'Smith House'), gst_mode: 'exclusive' }));
    await pullDown(tree);
    expect(words(tree)).toContain('All payments on this list');
    expect(linesIn(tree, 'plan-amount')).toEqual(['$27,500']);
    expect(shown(tree, 'plan-sum')).toHaveLength(0);
  });

  it('say so when the Job itself could not be read, with or without an older answer', async () => {
    server.on(LIST, () => withSums([FRAME]));
    server.on(JOB, NO_SIGNAL);
    const tree = await render(<JobPaymentsScreen />);
    expect(linesIn(tree, 'plan-amount')).toEqual(['$27,500']);
    expect(linesIn(tree, 'payments-job-unread')[0]).toMatch(/contract value may be missing or old/);

    server.on(JOB, () => ({ ...job('job-1', 'Smith House'), contract_value_ex_gst: '100000.00' }));
    await press(tree, 'payments-job-unread-refresh');
    expect(shown(tree, 'payments-job-unread')).toHaveLength(0);
    expect(linesIn(tree, 'plan-amount')).toEqual(['$100,000']);
    server.on(JOB, NO_SIGNAL);
    await pullDown(tree);
    expect(shown(tree, 'payments-job-unread')).toHaveLength(1);
    expect(linesIn(tree, 'plan-amount')).toEqual(['$100,000']);
  });

  it('none yet is one thing, not being able to read them another', async () => {
    server.on(LIST, NO_SIGNAL);
    const tree = await render(<JobPaymentsScreen />);
    expect(linesIn(tree, 'payments-problem')).toEqual([
      'Could not be read. Check the connection and try again.',
      'Retry',
    ]);
    expect(shown(tree, 'plan-empty')).toHaveLength(0);

    server.on(LIST, () => withSums([]));
    await press(tree, 'payments-problem-refresh');
    expect(shown(tree, 'payments-problem')).toHaveLength(0);
    expect(linesIn(tree, 'plan-empty')[0]).toMatch(/^Nothing here yet/);
    // The contract still says what the list is to add up to.
    expect(linesIn(tree, 'plan-amount')).toEqual(['$110,000']);
  });
});

describe('the payments of all Jobs', () => {
  const finished = {
    job_id: 'job-9',
    job_name: 'Old Shed',
    job_code: null,
    status: 'completed' as const,
  };
  const open = (payments: ClientPayment[], without: unknown[] = []) => () => ({
    payments,
    jobs_without_payments: without,
  });

  it('start with what is overdue, and leave none out', async () => {
    server.on(
      OPEN,
      open(
        [
          LOCK_UP,
          payment('p6', { name: 'Slab', expected_on: day(-1) }),
          FRAME,
          payment('p7', { name: 'Roof', asked_on: day(-1), due_on: day(6) }),
          FIT_OUT,
          payment('p8', {
            name: 'Last payment',
            job: finished,
            asked_on: day(-40),
            due_on: day(-1),
            receipts: [receipt('r1', '20000.00', day(-20))],
          }),
        ],
        [{ job_id: 'job-3', job_name: 'Park Shed', job_code: null, status: 'active' }],
      ),
    );
    const tree = await render(<AllJobsScreen />);
    // The later ones only as a number and a sum.
    expect(idsOf(shown(tree, 'payment:'))).toEqual(['p2', 'p8', 'p6', 'p7', 'p4']);
    expect(linesIn(tree, 'open-later')).toEqual(['1 payment, $27,500', 'Show']);
    await press(tree, 'open-later');
    expect(idsOf(shown(tree, 'payment:'))).toEqual(['p2', 'p8', 'p6', 'p7', 'p3', 'p4']);

    expect(row(tree, 'p2')).toEqual([
      'Smith House · Frame',
      `Due ${shortDay(-9)}, 9 days ago`,
      '$27,500',
    ]);
    // Money is owed whether or not the Job is finished; beside it what is open.
    expect(row(tree, 'p8')).toEqual([
      'Old Shed · Last payment',
      `Due ${shortDay(-1)}, 1 day ago`,
      '$20,000 of $27,500 received',
      'Archived',
      '$7,500',
    ]);
    expect(row(tree, 'p4')).toEqual(['Smith House · Fit-out', '$44,000']);
    expect(words(tree)).toContain('Look at your bank account before you chase it');
    // Only the question has buttons: the others are opened first.
    expect(buttons(tree)).toEqual(['payment-postpone:p6', 'payment-ask:p6']);

    await press(tree, 'no-plan:job-3');
    expect(mockRouter.navigate).toHaveBeenCalledWith('/jobs/job-3/payments');
  });

  it('nothing open is said, not left blank', async () => {
    server.on(OPEN, open([]));
    const tree = await render(<AllJobsScreen />);
    expect(shown(tree, 'open-none')).toHaveLength(1);
  });

  it('stay while there is no signal, marked as older, but not once the server says no', async () => {
    server.on(OPEN, open([FRAME]));
    const tree = await render(<AllJobsScreen />);
    server.on(OPEN, NO_SIGNAL);
    await pullDown(tree);
    expect(shown(tree, 'payments-older')).toHaveLength(1);
    expect(shown(tree, 'payment:p2')).toHaveLength(1);

    server.on(OPEN, () => Promise.reject(httpError(403, 'Admin access required')));
    await pullDown(tree);
    expect(linesIn(tree, 'payments-problem')).toEqual([
      'Only an admin can see and change client payments.',
    ]);
    expect(words(tree)).not.toContain('Frame');
  });

  it('a sign-in that ran out on a weak signal takes nothing off the screen', async () => {
    server.on(OPEN, open([FRAME]));
    const tree = await render(<AllJobsScreen />);
    server.on(OPEN, () => Promise.reject(httpError(401, 'Signature has expired')));
    await pullDown(tree);
    expect(shown(tree, 'payments-older')).toHaveLength(1);
    expect(shown(tree, 'payment:p2')).toHaveLength(1);
  });

  it('a server without them is not a fault of the connection', async () => {
    const tree = await render(<AllJobsScreen />);
    expect(linesIn(tree, 'payments-problem')).toEqual(['The server does not have this yet.']);
  });
});

describe('one payment', () => {
  beforeEach(() => {
    mockParams = { id: 'p1' };
  });
  const PARTLY = payment('p1', {
    version: 6,
    asked_on: day(-17),
    due_on: day(-9),
    receipts: [
      takenBack(receipt('r1', '1000.00', day(-5))),
      receipt('r2', '10000.00', day(-4)),
    ],
  });
  const confirmed = async () => {
    const question = mockAsk.mock.lastCall?.[0];
    await act(async () => question?.onConfirm());
    await flush();
    return question;
  };

  it('shows how it stands and everything recorded, what was taken back included', async () => {
    server.on(ONE, () => PARTLY);
    const tree = await render(<PaymentScreen />);
    expect(linesIn(tree, 'payment-amount')).toEqual(['$27,500']);
    expect(words(tree)).toContain('9 days overdue');
    expect(words(tree)).toContain('$10,000 received, $17,500 to come');
    expect(linesIn(tree, 'record-ask')[0]).toBe(`Asked ${shortDay(-17)}, due ${shortDay(-9)}`);
    expect(linesIn(tree, 'receipt:r2')).toEqual([
      `$10,000 received ${shortDay(-4)}`,
      expect.stringMatching(/^Entered by Alex Admin, /),
      'Take back',
    ]);
    expect(linesIn(tree, 'receipt:r1')).toEqual([
      `$1,000 received ${shortDay(-5)}`,
      expect.stringMatching(/^Entered by Alex Admin, /),
      expect.stringMatching(/^Taken back by Alex Admin, /),
    ]);
    // Money is on it: it cannot be taken off the list.
    expect(shown(tree, 'payment-remove')).toHaveLength(0);
    expect(buttons(tree)).toEqual(['payment-receive:p1', 'payment-ask:p1', 'payment-edit:p1']);
    await press(tree, 'payment-job');
    expect(mockRouter.navigate).toHaveBeenCalledWith('/jobs/job-1/payments');
  });

  it.each([
    ['before its day', { expected_on: day(9) }, ['ask', 'receive', 'edit']],
    ['from its day on', { expected_on: day(0) }, ['ask', 'postpone', 'receive', 'edit']],
    ['asked for', { asked_on: day(0), due_on: day(7) }, ['receive', 'ask', 'edit']],
    ['received', { receipts: [receipt('r1', '27500.00', day(0))] }, ['edit']],
  ])('offers what can come next: %s', async (_, over, steps) => {
    server.on(ONE, () => payment('p1', over));
    const tree = await render(<PaymentScreen />);
    expect(buttons(tree)).toEqual(steps.map((step) => `payment-${step}:p1`));
  });

  it('takes money back only after asking, and shows it at once', async () => {
    const UNDO = 'POST /client-payments/p1/receipts/r2/take-back';
    server.on(ONE, () => PARTLY);
    server.on(UNDO, () => {
      const receipts = PARTLY.receipts.map((r) => (r.receipt_id === 'r2' ? takenBack(r) : r));
      return payment('p1', { version: 7, asked_on: day(-17), due_on: day(-9), receipts });
    });
    const tree = await render(<PaymentScreen />);
    await press(tree, 'undo-receipt:r2');
    expect(server.sentTo(UNDO)).toEqual([]);
    // Read again on a weak signal: the answer to the change is enough.
    server.on(ONE, () => held().answer);
    const question = await confirmed();
    expect(question?.title).toBe(`Take back $10,000, received ${shortDay(-4)}?`);
    expect(server.sentTo(UNDO)).toEqual([{ expected_version: 6 }]);
    expect(shown(tree, 'undo-receipt:r2')).toHaveLength(0);
    expect(shown(tree, 'payment-remove')).toHaveLength(1);
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it('takes the asking back, money received or not', async () => {
    const UNDO = 'POST /client-payments/p1/ask/take-back';
    server.on(ONE, () => PARTLY);
    server.on(UNDO, () => {
      const next = payment('p1', { version: 7, receipts: PARTLY.receipts });
      server.on(ONE, () => next);
      return next;
    });
    const tree = await render(<PaymentScreen />);
    await press(tree, 'undo-ask');
    await confirmed();
    expect(server.sentTo(UNDO)).toEqual([{ expected_version: 6 }]);
    expect(shown(tree, 'record-ask')).toHaveLength(0);
    // Ready for the next mistake to be taken back.
    await press(tree, 'undo-receipt:r2');
    expect(mockAsk).toHaveBeenCalledTimes(2);
  });

  it('leaves the list and the page when it is taken off', async () => {
    const REMOVE = 'POST /client-payments/p1/remove';
    server.on(LIST, () => withSums([payment('p1'), LOCK_UP]));
    mockParams = { id: 'job-1' };
    await render(<JobPaymentsScreen />);
    mockParams = { id: 'p1' };
    server.on(ONE, () => payment('p1', { version: 2 }));
    server.on(REMOVE, () => null);
    const tree = await render(<PaymentScreen />);
    await press(tree, 'payment-remove');
    expect(server.sentTo(REMOVE)).toEqual([]);
    const answer = held<unknown>();
    server.on(ONE, () => answer.answer);
    server.on(LIST, () => held().answer);
    await confirmed();
    expect(server.sentTo(REMOVE)).toEqual([{ expected_version: 2 }]);
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    // While the page slides away it does not turn into an error.
    await act(async () => answer.fail(httpError(404, 'payment_not_found: gone')));
    await flush();
    expect(shown(tree, 'payments-problem')).toHaveLength(0);

    // The list is right before it has been read again.
    mockParams = { id: 'job-1' };
    const list = await render(<JobPaymentsScreen />);
    expect(idsOf(shown(list, 'payment:'))).toEqual(['p3']);
  });

  it('without an answer: sends the very same again, from the button it speaks of', async () => {
    const UNDO = 'POST /client-payments/p1/ask/take-back';
    server.on(ONE, () => PARTLY);
    server.on(UNDO, NO_SIGNAL);
    const tree = await render(<PaymentScreen />);
    expect(shown(tree, 'payment-again')).toHaveLength(0);
    await press(tree, 'undo-ask');
    await confirmed();
    expect(linesIn(tree, 'payment-again')).toEqual(['Send again']);
    server.on(UNDO, () => payment('p1', { version: 7, receipts: PARTLY.receipts }));
    await press(tree, 'payment-again');
    expect(server.sentTo(UNDO)).toEqual([{ expected_version: 6 }, { expected_version: 6 }]);
    expect(mockAsk).toHaveBeenCalledTimes(1);
    expect(shown(tree, 'payment-again')).toHaveLength(0);
    expect(shown(tree, 'payment-problem')).toHaveLength(0);
  });

  it('without an answer: says that it is not sure, until the payment shows how it went', async () => {
    server.on(ONE, () => PARTLY);
    server.on('POST /client-payments/p1/ask/take-back', NO_SIGNAL);
    const tree = await render(<PaymentScreen />);
    server.on(ONE, NO_SIGNAL);
    await press(tree, 'undo-ask');
    await confirmed();
    expect(linesIn(tree, 'payment-problem')[0]).toMatch(/^No answer came back/);
    expect(shown(tree, 'payments-older')).toHaveLength(1);

    server.on(ONE, () => payment('p1', { version: 7, receipts: PARTLY.receipts }));
    await pullDown(tree);
    expect(shown(tree, 'payment-problem')).toHaveLength(0);
    expect(shown(tree, 'payment-again')).toHaveLength(0);
    expect(shown(tree, 'record-ask')).toHaveLength(0);
  });

  it('opened without a signal it shows what the lists say, the newest of them', async () => {
    server.on(OPEN, () => ({ payments: [{ ...PARTLY, version: 5 }], jobs_without_payments: [] }));
    await render(<AllJobsScreen />);
    mockParams = { id: 'job-1' };
    server.on(LIST, () => withSums([LOCK_UP, { ...PARTLY, name: 'Frame and roof' }]));
    await render(<JobPaymentsScreen />);
    mockParams = { id: 'p1' };
    server.on(ONE, NO_SIGNAL);
    const tree = await render(<PaymentScreen />);
    expect(words(tree)).toContain('Frame and roof');
    expect(linesIn(tree, 'payment-amount')).toEqual(['$27,500']);
    expect(shown(tree, 'payments-older')).toHaveLength(1);

    server.on(ONE, () => payment('p1', { version: 7, amount: '30000.00' }));
    await press(tree, 'payments-older-refresh');
    expect(linesIn(tree, 'payment-amount')).toEqual(['$30,000']);
    expect(shown(tree, 'payments-older')).toHaveLength(0);
  });

  it('is not shown any more once it is off the list', async () => {
    server.on(ONE, () => payment('p1'));
    const tree = await render(<PaymentScreen />);
    server.on(ONE, GONE);
    await act(async () => client.invalidateQueries());
    await flush();
    expect(linesIn(tree, 'payments-problem')).toEqual(['This payment is no longer on the list.']);
    expect(shown(tree, 'payment-amount')).toHaveLength(0);
    expect(words(tree)).not.toContain('Frame');
  });
});

it.each([
  ['a Job’s list', LIST, 'job-1', <JobPaymentsScreen key="job" />],
  ['the list over all Jobs', OPEN, '', <AllJobsScreen key="all" />],
  ['one payment', ONE, 'p1', <PaymentScreen key="one" />],
])('somebody who is not the builder sees nothing on %s', async (_, route, id, page) => {
  mockParams = { id };
  server.on(route, () => Promise.reject(httpError(403, 'Admin access required')));
  const tree = await render(page);
  expect(linesIn(tree, 'payments-problem')).toEqual([
    'Only an admin can see and change client payments.',
  ]);
  expect(shown(tree, 'payment')).toHaveLength(0);
  expect(shown(tree, 'plan-add')).toHaveLength(0);
});

it('the lists read the same in Chinese', async () => {
  await setLanguage('zh');
  server.on(LIST, () => withSums([DEPOSIT, FRAME, LOCK_UP]));
  const tree = await render(<JobPaymentsScreen />);
  expect(linesIn(tree, 'plan-sum')).toEqual(['单子上一共 $66,000']);
  expect(row(tree, 'p1')).toEqual(['Deposit', `${shortDay(-58)} 收到`, '$11,000', '已收']);
  expect(row(tree, 'p2')).toEqual([
    'Frame',
    `${shortDay(-17)} 要款，${shortDay(-9)} 到期`,
    '$27,500',
    '过期 9 天',
  ]);
  expect(linesIn(tree, 'payment-receive:p2')).toEqual(['收到了']);
  expect(linesIn(tree, 'payment-ask:p3')).toEqual(['已经要款了']);
});
