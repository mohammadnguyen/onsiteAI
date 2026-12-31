/**
 * The five forms about a client payment (DEC-CLIENT-PAY-001): what they send,
 * when, and what they do when the server refuses or no answer comes.
 *
 * The real pages, request functions, query cache and words; only the server
 * is the test's. Lives under src/ because a file under app/ is a route.
 */
import { act, type ReactTestRenderer } from 'react-test-renderer';
import React from 'react';
import type { QueryClient } from '@tanstack/react-query';

type Prevented = (o: { data: { action: unknown } }) => void;
let mockGuard = { on: false, onPrevented: (() => undefined) as Prevented };
let mockGuardWhenLeaving: boolean[] = [];
const mockRouter = {
  navigate: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(() => mockGuardWhenLeaving.push(mockGuard.on)),
  canGoBack: () => true,
};
let mockParams: Record<string, string> = {};
let mockLoseFocus: () => void = () => undefined;
jest.mock('expo-router', () => ({
  get router() {
    return mockRouter;
  },
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (cb: () => () => void) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const react = require('react') as typeof import('react');
    react.useEffect(() => {
      mockLoseFocus = cb();
    }, [cb]);
  },
}));
const mockDispatch = jest.fn();
jest.mock('@react-navigation/native', () => ({
  usePreventRemove: (on: boolean, onPrevented: Prevented) => {
    mockGuard = { on, onPrevented };
  },
  useNavigation: () => ({ dispatch: mockDispatch }),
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
jest.mock('@react-native-community/datetimepicker', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../../api/client', () => require('../../siteLog/__tests__/support/fakeServer'));

import type { ClientPayment } from '../../api/clientPayments';
import { initI18n, setLanguage } from '../../i18n';
import { held, httpError, noSignal, server } from '../../siteLog/__tests__/support/fakeServer';
import {
  ADMIN,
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
import AskScreen from '../../../app/client-payments/[id]/ask';
import EditScreen from '../../../app/client-payments/[id]/edit';
import PostponeScreen from '../../../app/client-payments/[id]/postpone';
import ReceiveScreen from '../../../app/client-payments/[id]/receive';
import NewScreen from '../../../app/client-payments/new';
import { withSums } from '../queries';
import { day, payment, receipt, shortDay, takenBack } from './support';

const LIST = 'GET /jobs/job-1/client-payments';
const ADD = 'POST /jobs/job-1/client-payments';
const ASK = 'POST /client-payments/p1/ask';
const RECEIVE = 'POST /client-payments/p1/receipts';
const EDIT = 'PATCH /client-payments/p1';

const CHANGED = () => Promise.reject(httpError(409, 'payment_changed: changed in the meantime'));
const RECORDED = () => Promise.reject(httpError(409, 'looks_recorded: already on this Job'));
const NO_ANSWER = () => Promise.reject(noSignal());
const EXPIRED = () => Promise.reject(httpError(401, 'Signature has expired'));

let client: QueryClient;

beforeAll(async () => {
  await initI18n();
});

beforeEach(async () => {
  jest.clearAllMocks();
  mockGuardWhenLeaving = [];
  mockParams = { id: 'p1' };
  server.reset();
  client = freshCache();
  await setLanguage('en');
  signIn(ADMIN);
});

afterEach(unmountAll);

/** From now on the server has these, the first one being the page's. */
function has(...payments: ClientPayment[]): ClientPayment {
  server.on('GET /client-payments/p1', () => payments[0]);
  server.on(LIST, () => withSums(payments));
  return payments[0];
}

const saveLabel = (tree: ReactTestRenderer) => linesIn(tree, 'payment-save').join('');
const canSave = (tree: ReactTestRenderer) => !shown(tree, 'payment-save')[0].props.disabled;
const problem = (tree: ReactTestRenderer) => linesIn(tree, 'payment-problem').join('');
const words = (tree: ReactTestRenderer) => linesOf(tree.root).join('\n');

function field(tree: ReactTestRenderer, id: string) {
  const input = shown(tree, id).find((n) => typeof n.props.onChangeText === 'function');
  if (!input) throw new Error(`no field ${id}`);
  return input.props as { value: string; editable: boolean; onChangeText: (t: string) => void };
}

async function type(tree: ReactTestRenderer, id: string, text: string): Promise<void> {
  if (!field(tree, id).editable) throw new Error(`closed: ${id}`);
  await act(async () => field(tree, id).onChangeText(text));
  await flush();
}

type Calendar = { disabled: boolean; onChange: (event: { type: string }, day: Date) => void };
const calendar = (tree: ReactTestRenderer, id: string) => shown(tree, id)[0].props as Calendar;

/** Tap a day in an open calendar, whether or not it is closed to taps. */
async function tapDay(tree: ReactTestRenderer, id: string, iso: string): Promise<void> {
  const [y, m, d] = iso.split('-').map(Number);
  await act(async () => calendar(tree, id).onChange({ type: 'set' }, new Date(y, m - 1, d)));
  await flush();
}

/** Choose a day in the calendar below "due" or "expected". */
async function pickDay(tree: ReactTestRenderer, iso: string): Promise<void> {
  await press(tree, 'due-date-pick');
  await tapDay(tree, 'due-date-picker', iso);
}

/** The phone reads by itself, as it does when the app comes to the front. */
async function readAgain(): Promise<void> {
  await act(async () => client.invalidateQueries());
  await flush();
}

async function saveTwiceAtOnce(tree: ReactTestRenderer): Promise<void> {
  const { onPress } = shown(tree, 'payment-save')[0].props;
  await act(async () => {
    onPress();
    onPress();
  });
  await flush();
}

describe('asked for it', () => {
  it('records nothing until the button that names the amount and the day is pressed', async () => {
    const p = has(payment('p1', { version: 3, expected_on: day(0) }));
    server.on(ASK, () => has({ ...p, version: 4, asked_on: day(0), due_on: day(7) }));
    const tree = await render(<AskScreen />);
    expect(words(tree)).toContain('Frame · $27,500');
    expect(words(tree)).toContain('Smith House');
    expect(saveLabel(tree)).toBe(`Record: asked for $27,500 on ${shortDay(0)}`);
    expect(server.sentTo(ASK)).toEqual([]);

    await saveTwiceAtOnce(tree);
    expect(server.sentTo(ASK)).toEqual([
      { expected_version: 3, amount: '27500.00', asked_on: day(0), due_on: day(7) },
    ]);
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    // Nothing is asked on the way out: it is saved.
    expect(mockGuardWhenLeaving).toEqual([false]);
  });

  it('gives the client as many days as the last time on this Job', async () => {
    const before = payment('p0', { asked_on: day(-30), due_on: day(-16) });
    has(payment('p1'), before);
    server.on(ASK, () => payment('p1'));
    const tree = await render(<AskScreen />);
    await press(tree, 'date-yesterday');
    await press(tree, 'payment-save');
    expect(server.sentTo(ASK)[0]).toMatchObject({ asked_on: day(-1), due_on: day(13) });
  });

  it('takes the amount as asked for, above what has arrived already', async () => {
    has(payment('p1', { receipts: [receipt('r1', '10000.00', day(-3))] }));
    server.on(ASK, () => payment('p1'));
    const tree = await render(<AskScreen />);
    expect(words(tree)).toContain('$10,000 received, $17,500 to come');
    await type(tree, 'payment-amount', '10,000');
    expect(canSave(tree)).toBe(false);
    expect(words(tree)).toContain('It has to be more than the $10,000 already received.');

    await type(tree, 'payment-amount', '28,000');
    await press(tree, 'payment-save');
    expect(server.sentTo(ASK)[0]).toMatchObject({ amount: '28000.00' });
  });

  it('does not take a due day before the day of asking', async () => {
    has(payment('p1'));
    const tree = await render(<AskScreen />);
    await pickDay(tree, day(-1));
    expect(canSave(tree)).toBe(false);
    expect(words(tree)).toContain('The due day is before the day you asked.');
  });

  it('corrects what was recorded: it starts from the days given before', async () => {
    has(payment('p1', { version: 5, asked_on: day(-9), due_on: day(-2) }));
    server.on(ASK, () => payment('p1'));
    const tree = await render(<AskScreen />);
    await pickDay(tree, day(5));
    await press(tree, 'payment-save');
    expect(server.sentTo(ASK)).toEqual([
      { expected_version: 5, amount: '27500.00', asked_on: day(-9), due_on: day(5) },
    ]);
  });

  it('saves nothing on a payment changed meanwhile, shows it as it is now, and asks again', async () => {
    has(payment('p1', { version: 3 }));
    server.on(ASK, () => {
      has(payment('p1', { version: 4, amount: '30000.00' }));
      return CHANGED();
    });
    const tree = await render(<AskScreen />);
    await press(tree, 'payment-save');
    expect(problem(tree)).toMatch(/^This payment was changed in the meantime, so nothing was saved/);
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(words(tree)).toContain('Frame · $30,000');
    // What they had in front of them stays in the field; they decide.
    expect(field(tree, 'payment-amount').value).toBe('27500');

    server.on(ASK, () => payment('p1'));
    await type(tree, 'payment-amount', '30000');
    await press(tree, 'payment-save');
    expect(server.sentTo(ASK)[1]).toMatchObject({ expected_version: 4, amount: '30000.00' });
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });
});

describe('changed on another phone while the form is open', () => {
  const NOW = {
    version: 4,
    name: 'Frame stage',
    amount: '30000.00',
    asked_on: day(-2),
    due_on: day(12),
  };
  it.each([
    ['asked for it', <AskScreen key="ask" />, ASK, 'payment-amount', '27000'],
    ['money received', <ReceiveScreen key="receive" />, RECEIVE, null, ''],
    ['not yet', <PostponeScreen key="postpone" />, EDIT, null, ''],
    ['edit', <EditScreen key="edit" />, EDIT, 'payment-amount', '28000'],
  ])('%s: nothing is saved until they have been told', async (_, page, route, typed, text) => {
    has(payment('p1', { version: 3, expected_on: day(0) }));
    server.on(route, (sent) => (sent.expected_version === 4 ? payment('p1') : CHANGED()));
    const tree = await render(page);
    if (typed) await type(tree, typed, text);

    has(payment('p1', NOW));
    await readAgain();
    // How it stands is on the page, and it was not they who changed it.
    expect(words(tree)).toContain('Frame stage · $30,000');
    expect(words(tree)).toContain(`Asked ${shortDay(-2)}, due ${shortDay(12)}`);
    await press(tree, 'payment-save');
    expect(server.sentTo(route)[0].expected_version).toBe(3);
    expect(problem(tree)).toMatch(/^This payment was changed in the meantime/);
    expect(mockRouter.back).not.toHaveBeenCalled();

    await press(tree, 'payment-save');
    expect(server.sentTo(route)[1].expected_version).toBe(4);
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });
});

describe('money received', () => {
  it('starts with what is open and today, and says both on the button', async () => {
    const p = has(
      payment('p1', {
        version: 2,
        asked_on: day(-9),
        due_on: day(-2),
        receipts: [receipt('r1', '10000.00', day(-5))],
      }),
    );
    server.on(RECEIVE, () =>
      has(payment('p1', { ...p, version: 3, receipts: [receipt('r2', '27500.00', day(0))] })),
    );
    const tree = await render(<ReceiveScreen />);
    expect(saveLabel(tree)).toBe(`Record: $17,500 received on ${shortDay(0)}`);
    await saveTwiceAtOnce(tree);
    expect(server.sentTo(RECEIVE)).toEqual([
      {
        expected_version: 2,
        create_client_id: expect.any(String),
        amount: '17500.00',
        received_on: day(0),
      },
    ]);
    expect(mockAsk).not.toHaveBeenCalled();
    expect(mockGuardWhenLeaving).toEqual([false]);
  });

  it('takes a part of it, on an earlier day, and never more than is open', async () => {
    has(payment('p1'));
    server.on(RECEIVE, () => payment('p1'));
    const tree = await render(<ReceiveScreen />);
    await type(tree, 'payment-amount', '27500.01');
    expect(canSave(tree)).toBe(false);
    expect(words(tree)).toContain('Only $27,500 is still open here.');

    await type(tree, 'payment-amount', '10000');
    await press(tree, 'date-yesterday');
    expect(saveLabel(tree)).toBe(`Record: $10,000 received on ${shortDay(-1)}`);
    await press(tree, 'payment-save');
    expect(server.sentTo(RECEIVE)[0]).toMatchObject({
      amount: '10000.00',
      received_on: day(-1),
    });
  });

  it('asks first when the same amount is on the Job already, whichever line it is on', async () => {
    has(
      payment('p1', { amount: '11000.00' }),
      payment('p0', {
        name: 'Deposit',
        amount: '11000.00',
        receipts: [receipt('r0', '11000.00', day(-1))],
      }),
    );
    server.on(RECEIVE, () => payment('p1'));
    const tree = await render(<ReceiveScreen />);
    await press(tree, 'payment-save');
    expect(server.sentTo(RECEIVE)).toEqual([]);
    const [question] = mockAsk.mock.calls[0];
    expect(question.title).toBe('Is this the same money?');
    expect(question.body).toBe(
      `$11,000 is already recorded for “Deposit”, received ${shortDay(-1)}. Record it once more?`,
    );
    // Said no: the form is as it was. Said yes: recorded, once.
    expect(canSave(tree)).toBe(true);
    await act(async () => question.onConfirm());
    await flush();
    expect(server.sentTo(RECEIVE)).toHaveLength(1);
    expect(server.sentTo(RECEIVE)[0]).toMatchObject({ amount: '11000.00', other_money: true });
  });

  it('asks about what is on the payment itself, though the Job’s list cannot be read', async () => {
    has(payment('p1', { receipts: [receipt('r1', '10000.00', day(0))] }));
    server.on(LIST, NO_ANSWER);
    const tree = await render(<ReceiveScreen />);
    await type(tree, 'payment-amount', '10000');
    await press(tree, 'payment-save');
    expect(mockAsk).toHaveBeenCalledTimes(1);
    expect(server.sentTo(RECEIVE)).toEqual([]);
  });

  it('does not ask about money that was taken back', async () => {
    has(payment('p1', { receipts: [takenBack(receipt('r1', '27500.00', day(0)))] }));
    server.on(RECEIVE, () => payment('p1'));
    const tree = await render(<ReceiveScreen />);
    await press(tree, 'payment-save');
    expect(mockAsk).not.toHaveBeenCalled();
    expect(server.sentTo(RECEIVE)).toHaveLength(1);
  });

  it('does not wait for the Job’s list: the server knows what is on it', async () => {
    const p = has(payment('p1'));
    const list = held<unknown>();
    server.on(LIST, () => list.answer);
    server.on(RECEIVE, (sent) => (sent.other_money ? payment('p1') : RECORDED()));
    const tree = await render(<ReceiveScreen />);
    await press(tree, 'payment-save');
    expect(mockAsk).not.toHaveBeenCalled();
    expect(problem(tree)).toMatch(/^The same amount is already recorded on this job, so nothing/);

    // Pressed again it is the question, and "no" sends nothing.
    await press(tree, 'payment-save');
    expect(server.sentTo(RECEIVE)).toHaveLength(1);
    expect(mockAsk.mock.lastCall?.[0].body).toBe(
      '$27,500 is already recorded on this job. Record it once more?',
    );
    // By now the list is there, and says which one it is.
    const twin = payment('p0', { name: 'Slab', receipts: [receipt('r0', '27500.00', day(-1))] });
    await act(async () => list.give(withSums([p, twin])));
    await press(tree, 'payment-save');
    expect(mockAsk.mock.lastCall?.[0].body).toContain('already recorded for “Slab”');

    await act(async () => mockAsk.mock.lastCall?.[0].onConfirm());
    await flush();
    const [first, second] = server.sentTo(RECEIVE);
    expect(second).toEqual({ ...first, other_money: true });
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it('takes another amount for other money', async () => {
    has(payment('p1'));
    server.on(RECEIVE, (sent) => (sent.amount === '27500.00' ? RECORDED() : payment('p1')));
    const tree = await render(<ReceiveScreen />);
    await press(tree, 'payment-save');
    await type(tree, 'payment-amount', '20000');
    await press(tree, 'payment-save');
    expect(mockAsk).not.toHaveBeenCalled();
    expect(server.sentTo(RECEIVE)[1]).not.toHaveProperty('other_money');
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it('without an answer: says so, closes the fields, and sends the very same again', async () => {
    has(payment('p1'));
    server.on(RECEIVE, NO_ANSWER);
    const tree = await render(<ReceiveScreen />);
    await type(tree, 'payment-amount', '10000');
    await press(tree, 'payment-save');
    expect(problem(tree)).toMatch(/^No answer came back, so it may or may not be saved/);
    expect(saveLabel(tree)).toBe('Send again');
    expect(field(tree, 'payment-amount')).toMatchObject({ value: '10000', editable: false });
    expect(mockGuard.on).toBe(true);

    // It had been saved after all, and the payment on screen says so by now.
    has(payment('p1', { version: 2, receipts: [receipt('r1', '10000.00', day(0))] }));
    server.on(RECEIVE, () => payment('p1', { version: 2 }));
    await readAgain();
    await press(tree, 'payment-save');
    const [first, second] = server.sentTo(RECEIVE);
    expect(second).toEqual(first);
    expect(mockAsk).not.toHaveBeenCalled();
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it('without an answer: the day cannot be changed either', async () => {
    has(payment('p1'));
    server.on(RECEIVE, NO_ANSWER);
    const tree = await render(<ReceiveScreen />);
    await press(tree, 'date-custom');
    await tapDay(tree, 'date-picker-native', day(-3));
    expect(calendar(tree, 'date-picker-native').disabled).toBe(false);
    await press(tree, 'payment-save');
    expect(calendar(tree, 'date-picker-native').disabled).toBe(true);
    const pill = linesIn(tree, 'date-custom');
    await tapDay(tree, 'date-picker-native', day(-5));
    expect(linesIn(tree, 'date-custom')).toEqual(pill);
    await press(tree, 'payment-save');
    expect(server.sentTo(RECEIVE).map((sent) => sent.received_on)).toEqual([day(-3), day(-3)]);
  });

  it('keeps what was filled in when the sign-in ran out on a weak signal', async () => {
    has(payment('p1'));
    const tree = await render(<ReceiveScreen />);
    await type(tree, 'payment-amount', '10000');
    server.on('GET /client-payments/p1', EXPIRED);
    server.on(LIST, EXPIRED);
    await readAgain();
    expect(field(tree, 'payment-amount').value).toBe('10000');
    expect(shown(tree, 'payments-older')).toHaveLength(1);

    // Nor does it say that nothing was saved: that is not known.
    server.on(RECEIVE, EXPIRED);
    await press(tree, 'payment-save');
    expect(problem(tree)).toMatch(/^No answer came back/);
    expect(saveLabel(tree)).toBe('Send again');
  });

  it('has no form for a payment received in full, and nothing to lose on it', async () => {
    has(payment('p1'));
    const tree = await render(<ReceiveScreen />);
    await type(tree, 'payment-amount', '10000');
    expect(mockGuard.on).toBe(true);
    has(payment('p1', { version: 2, receipts: [receipt('r1', '27500.00', day(-1))] }));
    await readAgain();
    expect(shown(tree, 'received-in-full')).toHaveLength(1);
    expect(shown(tree, 'payment-save')).toHaveLength(0);
    expect(mockGuard.on).toBe(false);
  });
});

describe('not yet', () => {
  it('moves the expected day, a week on unless another is picked', async () => {
    has(payment('p1', { version: 3, expected_on: day(-2) }));
    server.on(EDIT, () => payment('p1'));
    const tree = await render(<PostponeScreen />);
    expect(words(tree)).toContain(`Expected ${shortDay(-2)}`);
    expect(saveLabel(tree)).toBe(`Move it to ${shortDay(7)}`);
    await pickDay(tree, day(0));
    expect(canSave(tree)).toBe(false);
    expect(words(tree)).toContain('Choose a day after today.');

    await pickDay(tree, day(21));
    await press(tree, 'payment-save');
    expect(server.sentTo(EDIT)).toEqual([{ expected_version: 3, expected_on: day(21) }]);
  });

  it('without an answer: the calendar left open is closed to taps', async () => {
    has(payment('p1', { expected_on: day(-2) }));
    server.on(EDIT, NO_ANSWER);
    const tree = await render(<PostponeScreen />);
    await press(tree, 'due-date-pick');
    await press(tree, 'payment-save');
    expect(calendar(tree, 'due-date-picker').disabled).toBe(true);
    const [value] = linesIn(tree, 'due-date-value');
    await tapDay(tree, 'due-date-picker', day(30));
    expect(linesIn(tree, 'due-date-value')).toEqual([value]);
  });
});

describe('edit', () => {
  it('sends only what is different', async () => {
    has(payment('p1', { version: 3, expected_on: day(20) }));
    server.on(EDIT, () => payment('p1'));
    const tree = await render(<EditScreen />);
    expect(canSave(tree)).toBe(false);
    await type(tree, 'payment-name', '  Frame stage ');
    await press(tree, 'due-date-clear');
    // The same amount, written another way.
    await type(tree, 'payment-amount', '$27,500.00');
    await press(tree, 'payment-save');
    expect(server.sentTo(EDIT)).toEqual([
      { expected_version: 3, name: 'Frame stage', expected_on: null },
    ]);
  });

  it('keeps the amount at or above what was received, and offers no expected day once asked', async () => {
    has(
      payment('p1', {
        asked_on: day(-9),
        due_on: day(-2),
        receipts: [receipt('r1', '10000.00', day(-3))],
      }),
    );
    const tree = await render(<EditScreen />);
    expect(shown(tree, 'due-date-value')).toHaveLength(0);
    await type(tree, 'payment-amount', '9999.99');
    expect(canSave(tree)).toBe(false);
    expect(words(tree)).toContain('It cannot be less than the $10,000 already received.');
    await type(tree, 'payment-amount', '10000');
    expect(canSave(tree)).toBe(true);
  });
});

it('edit says that another amount is then also the one asked for', async () => {
  has(payment('p1', { asked_on: day(-9), due_on: day(-2) }));
  const tree = await render(<EditScreen />);
  expect(words(tree)).toContain('With GST, if the job has GST.');
  await type(tree, 'payment-amount', '30000');
  expect(words(tree)).toContain(`You asked for this payment on ${shortDay(-9)}. The new amount`);
});

describe('add a payment', () => {
  beforeEach(() => {
    mockParams = { jobId: 'job-1' };
    server.on('GET /jobs/job-1', () => ({
      ...job('job-1', 'Smith House'),
      contract_value_ex_gst: '100000.00',
      gst_mode: 'inclusive',
    }));
    has();
    server.on(ADD, (sent) =>
      payment(String(sent.name), {
        name: String(sent.name),
        amount: String(sent.amount),
        expected_on: sent.expected_on as string | null,
      }),
    );
  });

  it('needs a name and an amount; the day may be left out', async () => {
    const tree = await render(<NewScreen />);
    expect(mockGuard.on).toBe(false);
    await type(tree, 'payment-name', 'Deposit');
    expect(canSave(tree)).toBe(false);
    await type(tree, 'payment-amount', '11000');
    expect(mockGuard.on).toBe(true);
    await press(tree, 'payment-save');
    expect(server.sentTo(ADD)).toEqual([
      {
        create_client_id: expect.any(String),
        name: 'Deposit',
        amount: '11000.00',
        expected_on: null,
      },
    ]);
    expect(mockGuardWhenLeaving).toEqual([false]);
  });

  it('stays for the next one, with the sum so far and another key', async () => {
    const tree = await render(<NewScreen />);
    expect(linesIn(tree, 'payment-list-so-far')).toEqual([
      'Contract $110,000. On the list so far: $0.',
    ]);
    await type(tree, 'payment-name', 'Deposit');
    await type(tree, 'payment-amount', '11000');
    // Read again on a weak signal: the answer to the save is enough.
    server.on(LIST, () => held().answer);
    await press(tree, 'payment-save-next');
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(linesIn(tree, 'payment-added')).toEqual(['Added: Deposit, $11,000.']);
    expect(linesIn(tree, 'payment-list-so-far')).toEqual([
      'Contract $110,000. On the list so far: $11,000.',
    ]);
    expect(field(tree, 'payment-name').value).toBe('');
    expect(field(tree, 'payment-amount').value).toBe('');
    expect(mockGuard.on).toBe(false);

    await type(tree, 'payment-name', 'Frame');
    await type(tree, 'payment-amount', '27500');
    await pickDay(tree, day(30));
    await press(tree, 'payment-save');
    const [first, second] = server.sentTo(ADD);
    expect(second).toMatchObject({ name: 'Frame', expected_on: day(30) });
    expect(second.create_client_id).not.toBe(first.create_client_id);
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it('takes the Job off those without a list before all is read again', async () => {
    const others = [{ job_id: 'job-1' }, { job_id: 'job-2' }];
    client.setQueryData(['client-payments', 'open'], { payments: [], jobs_without_payments: others });
    const tree = await render(<NewScreen />);
    await type(tree, 'payment-name', 'Deposit');
    await type(tree, 'payment-amount', '11000');
    await press(tree, 'payment-save');
    expect(client.getQueryData(['client-payments', 'open'])).toEqual({
      payments: [expect.objectContaining({ name: 'Deposit' })],
      jobs_without_payments: [{ job_id: 'job-2' }],
    });
  });

  it('says that the sum so far is older when it could not be read again', async () => {
    const tree = await render(<NewScreen />);
    expect(shown(tree, 'payments-older')).toHaveLength(0);
    server.on('GET /jobs/job-1', NO_ANSWER);
    await readAgain();
    expect(shown(tree, 'payments-older')).toHaveLength(1);
    expect(shown(tree, 'payment-list-so-far')).toHaveLength(1);
    expect(field(tree, 'payment-name').editable).toBe(true);
  });

  it('has no form for somebody who may not add one', async () => {
    server.on(LIST, () => Promise.reject(httpError(403, 'Admin access required')));
    const tree = await render(<NewScreen />);
    expect(linesIn(tree, 'payments-problem')).toEqual([
      'Only an admin can see and change client payments.',
    ]);
    expect(shown(tree, 'payment-save')).toHaveLength(0);
  });

  it('counts a name like the server does', async () => {
    const tree = await render(<NewScreen />);
    await type(tree, 'payment-amount', '11000');
    // 120 characters, though each takes two places in the phone's memory.
    await type(tree, 'payment-name', '🏠'.repeat(120));
    expect(canSave(tree)).toBe(true);
    await type(tree, 'payment-name', 'a'.repeat(121));
    expect(canSave(tree)).toBe(false);
    expect(words(tree)).toContain('At most 120 characters.');
  });

  it('asks before what was entered is lost, and says when it may be saved', async () => {
    const tree = await render(<NewScreen />);
    await type(tree, 'payment-name', 'Deposit');
    await type(tree, 'payment-amount', '11000');
    const leave = () => act(() => mockGuard.onPrevented({ data: { action: 'back' } }));
    leave();
    expect(mockAsk.mock.lastCall?.[0].body).toBe('What you entered will be lost.');

    server.on(ADD, NO_ANSWER);
    await press(tree, 'payment-save');
    leave();
    const question = mockAsk.mock.lastCall?.[0];
    expect(question?.body).toMatch(/^It may be saved already, or not/);
    act(() => question?.onConfirm());
    expect(mockDispatch).toHaveBeenCalledWith('back');
  });
});

it('reads in Chinese with the day first', async () => {
  await setLanguage('zh');
  has(payment('p1', { name: '框架' }));
  const tree = await render(<ReceiveScreen />);
  expect(saveLabel(tree)).toBe(`记下：${shortDay(0)} 收到 $27,500`);
});

it('a refusal in the server’s own English is never shown', async () => {
  has(payment('p1'));
  server.on(RECEIVE, () => Promise.reject(httpError(422, 'date_too_far: more than 5 years away')));
  const tree = await render(<ReceiveScreen />);
  await press(tree, 'payment-save');
  expect(problem(tree)).toBe('That day is too far away.');
  server.on(RECEIVE, () => Promise.reject(httpError(422, 'value is not a valid decimal')));
  await press(tree, 'payment-save');
  expect(problem(tree)).toBe('The server did not accept this. Nothing was saved.');
});

it('an answer that comes when another page is in front does not close that page', async () => {
  has(payment('p1'));
  const answer = held<ClientPayment>();
  server.on(RECEIVE, () => answer.answer);
  const tree = await render(<ReceiveScreen />);
  await press(tree, 'payment-save');
  mockLoseFocus();
  await act(async () => answer.give(payment('p1', { version: 2 })));
  await flush();
  expect(mockRouter.back).not.toHaveBeenCalled();
});

it('"leave" does nothing any more once the save has closed the page', async () => {
  has(payment('p1'));
  const answer = held<ClientPayment>();
  server.on(RECEIVE, () => answer.answer);
  const tree = await render(<ReceiveScreen />);
  await press(tree, 'payment-save');
  act(() => mockGuard.onPrevented({ data: { action: 'back' } }));
  await act(async () => answer.give(payment('p1', { version: 2 })));
  await flush();
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
  act(() => tree.unmount());
  act(() => mockAsk.mock.lastCall?.[0].onConfirm());
  expect(mockDispatch).not.toHaveBeenCalled();
});

it('an answer that comes after signing out is kept nowhere', async () => {
  has(payment('p1'));
  const answer = held<ClientPayment>();
  server.on(RECEIVE, () => answer.answer);
  const tree = await render(<ReceiveScreen />);
  await press(tree, 'payment-save');
  act(() => useAuthStore.setState({ accessToken: null, sessionNonce: 2 }));
  client.clear();
  await act(async () => answer.give(payment('p1', { version: 2 })));
  await flush();
  expect(JSON.stringify(client.getQueryCache().getAll().map((q) => q.state.data ?? null))).not.toContain(
    'Frame',
  );
  expect(mockRouter.back).not.toHaveBeenCalled();
});
