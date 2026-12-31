/**
 * What the phone works out about client payments by itself: which amount was
 * typed, how a payment stands on the reader's day, and whether money was
 * recorded before (DEC-CLIENT-PAY-001).
 */
import { amountText, contractPrice, money, sameMoney, typedAmount } from '../amounts';
import { withSums } from '../queries';
import { looksRecorded, stageOf, usualTerm } from '../rules';
import { payment, receipt, takenBack } from './support';

const TODAY = '2027-01-01';
const YESTERDAY = '2026-12-31';
const TOMORROW = '2027-01-02';

describe('a typed amount', () => {
  it.each([
    ['27500', '27500.00'],
    ['27500.5', '27500.50'],
    ['27500.', '27500.00'],
    ['$27,500', '27500.00'],
    ['1,234,567.89', '1234567.89'],
    [' 27 500 ', '27500.00'],
    ['.5', '0.50'],
    ['9999999999.99', '9999999999.99'],
  ])('%s is %s', (text, amount) => {
    expect(typedAmount(text)).toBe(amount);
  });

  it.each(['', '.', '0', '0.00', '-5', 'abc', '27,50', '27,500,0', '1.234', '1.2.3', '12345678901'])(
    '"%s" is not one',
    (text) => {
      expect(typedAmount(text)).toBeNull();
    },
  );

  it('starts from what was saved, and reads back as the same amount', () => {
    expect(amountText('27500.00')).toBe('27500');
    expect(amountText('27500.50')).toBe('27500.50');
    expect(typedAmount(amountText('27500.50'))).toBe('27500.50');
  });
});

describe('an amount on screen', () => {
  it('has cents only when there are some', () => {
    expect(money('27500.00')).toBe('$27,500');
    expect(money('27500.50')).toBe('$27,500.50');
    expect(money(0)).toBe('$0');
  });

  it('the contract price is what the client pays: with GST where the Job has GST', () => {
    const job = (value: string | null, mode: 'inclusive' | 'exclusive') =>
      contractPrice({ contract_value_ex_gst: value, gst_mode: mode });
    expect(job('100000.00', 'inclusive')).toEqual({ amount: 110000, withGst: true });
    expect(job('100000.00', 'exclusive')).toEqual({ amount: 100000, withGst: false });
    expect(job(null, 'inclusive')).toBeNull();
    expect(job('0.00', 'inclusive')).toBeNull();
    expect(contractPrice(undefined)).toBeNull();
  });

  it('a cent lost by taking GST off and putting it back on is no difference', () => {
    expect(sameMoney(110000, '110000.01')).toBe(true);
    expect(sameMoney(110000, '110000.02')).toBe(false);
  });
});

describe('how a payment stands', () => {
  const asked = (due: string) => ({ asked_on: '2026-12-15', due_on: due });

  it.each([
    ['overdue from the day after the due day', asked(YESTERDAY), 'overdue'],
    ['not overdue on the due day itself', asked(TODAY), 'waiting'],
    ['a question from the expected day on', { expected_on: TODAY }, 'question'],
    ['still a question later', { expected_on: YESTERDAY }, 'question'],
    ['nothing to ask before that day', { expected_on: TOMORROW }, 'later'],
    ['without a day, never a question', {}, 'no_day'],
    // Once it was asked for, the expected day no longer matters.
    ['asked for before it was expected', { ...asked(TOMORROW), expected_on: TODAY }, 'waiting'],
  ])('%s', (_, dates, stage) => {
    expect(stageOf(payment('p', dates), TODAY)).toBe(stage);
  });

  it('is received only when all of it is, whatever the dates say', () => {
    const with_ = (amount: string) =>
      payment('p', { ...asked(YESTERDAY), receipts: [receipt('r', amount, YESTERDAY)] });
    expect(stageOf(with_('27499.99'), TODAY)).toBe('overdue');
    expect(stageOf(with_('27500.00'), TODAY)).toBe('received');
  });
});

describe('the days a client is given to pay', () => {
  it('are a week, until something on this Job says otherwise', () => {
    expect(usualTerm([])).toBe(7);
    expect(usualTerm([payment('p')])).toBe(7);
  });

  it('are those of the payment asked for last', () => {
    const list = [
      payment('a', { asked_on: '2026-12-10', due_on: '2026-12-24' }),
      payment('b', { asked_on: '2026-11-01', due_on: '2026-11-06' }),
    ];
    expect(usualTerm(list)).toBe(14);
  });
});

describe('money that may have been recorded already', () => {
  // Entered the day it arrived, ten days before "now".
  const NOW = Date.parse('2027-01-01T01:00:00Z');
  const old = receipt('r', '11000.00', '2026-12-22');
  const found = (r = old, amount = '11000.00', on = '2026-12-23') =>
    looksRecorded([payment('other'), payment('p', { receipts: [r] })], amount, on, NOW);

  it('is the same amount a day apart, on whichever payment of the Job', () => {
    expect(found()?.payment.client_payment_id).toBe('p');
    expect(found()?.receipt.receipt_id).toBe('r');
  });

  it('is not the same amount weeks apart, nor another amount', () => {
    expect(found(old, '11000.00', '2026-12-24')).toBeNull();
    expect(found(old, '11000.01')).toBeNull();
  });

  it('is the same amount entered a moment ago, whatever day it is given', () => {
    const justNow = { ...old, created_at: '2027-01-01T00:55:00Z' };
    expect(found(justNow, '11000.00', '2026-12-30')).not.toBeNull();
  });

  it('is not one that was taken back', () => {
    expect(found(takenBack(old))).toBeNull();
  });
});

it('a list changed on the phone adds up like the server’s', () => {
  const plan = withSums([
    payment('a', { amount: '11000.10', receipts: [receipt('r', '11000.10', TODAY)] }),
    payment('b', {
      amount: '27500.20',
      asked_on: TODAY,
      due_on: TOMORROW,
      receipts: [receipt('s', '7500.00', TODAY)],
    }),
    payment('c', { amount: '5000.00' }),
  ]);
  expect(plan).toMatchObject({
    planned: '43500.30',
    received: '18500.10',
    waiting: '20000.20',
    not_asked: '5000.00',
  });
});
