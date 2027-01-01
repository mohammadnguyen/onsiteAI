/**
 * On which days the phone reminds, and with which words. Days are written out
 * here: nothing depends on the day the test runs.
 */
import type { TFunction } from 'i18next';

import type { ClientPayment } from '../../api/clientPayments';
import { payment, receipt } from '../../clientPayments/__tests__/support';
import i18n, { initI18n, setLanguage } from '../../i18n';
import { NEVER_SET_UP, payDay, payList } from '../../payDay/__tests__/support';
import { ahead, forClientPayments, forPayDay, timeOf } from '../plan';

const t: TFunction = ((key: string, o?: object) => i18n.t(key, o as never)) as never;
const of = (...payments: ClientPayment[]) =>
  forClientPayments({ payments, jobs_without_payments: [] }, t).map(
    ({ day, body }) => `${day} ${body.split('\n')[0]}`,
  );

beforeAll(initI18n);
beforeEach(() => setLanguage('en'));

describe('for pay day', () => {
  it('is one for every pay day the server names', () => {
    const coming = ['2027-03-12', '2027-03-19'];
    expect(forPayDay(payDay(payList(2, []), { coming }), t)).toEqual([
      { day: '2027-03-12', title: 'Pay day today', body: 'Open Forey to see the list' },
      { day: '2027-03-19', title: 'Pay day today', body: 'Open Forey to see the list' },
    ]);
  });

  it('is none while pay day is not in use', () => {
    expect(forPayDay(NEVER_SET_UP, t)).toEqual([]);
  });

  it('speaks the language of the app', async () => {
    await setLanguage('zh');
    const [first] = forPayDay(payDay(payList(2, []), { coming: ['2027-03-12'] }), t);
    expect([first.title, first.body]).toEqual(['今天发工资', '打开 Forey 看名单']);
  });
});

describe('for client payments', () => {
  it('asks on the day one is expected, as long as it was not asked for', () => {
    expect(of(payment('p1', { expected_on: '2027-03-15' }))).toEqual([
      '2027-03-15 can you ask for 1 yet?',
    ]);
  });

  it('is on the first day one is overdue, once it was asked for', () => {
    const asked = { expected_on: '2027-02-20', asked_on: '2027-02-21', due_on: '2027-02-28' };
    expect(of(payment('p1', asked))).toEqual(['2027-03-01 1 overdue']);
  });

  it('is none for a payment received in full, and none without a day', () => {
    const paidUp = payment('p1', {
      amount: '100.00',
      expected_on: '2027-03-15',
      receipts: [receipt('r1', '100.00', '2027-03-01')],
    });
    expect(of(paidUp, payment('p2'))).toEqual([]);
  });

  it('is still one while a part of the payment is open', () => {
    const partly = payment('p1', {
      amount: '100.00',
      asked_on: '2027-03-01',
      due_on: '2027-03-08',
      receipts: [receipt('r1', '40.00', '2027-03-05')],
    });
    expect(of(partly)).toEqual(['2027-03-09 1 overdue']);
  });

  it('is one a day, and says what the line on Home will say on that day', () => {
    const overdueBefore = payment('p1', { asked_on: '2027-03-01', due_on: '2027-03-08' });
    const overdueThen = payment('p2', { asked_on: '2027-03-07', due_on: '2027-03-14' });
    const expectedThen = payment('p3', { expected_on: '2027-03-15' });
    const alsoThen = payment('p4', { expected_on: '2027-03-15' });
    const later = payment('p5', { expected_on: '2027-04-01' });
    expect(of(overdueBefore, overdueThen, expectedThen, alsoThen, later)).toEqual([
      '2027-03-09 1 overdue',
      '2027-03-15 2 overdue · can you ask for 2 yet?',
      '2027-04-01 2 overdue · can you ask for 3 yet?',
    ]);
  });

  it('names no Job, no payment and no amount, in either language', async () => {
    const one = payment('p1', { expected_on: '2027-03-15' });
    for (const language of ['en', 'zh'] as const) {
      await setLanguage(language);
      const said = JSON.stringify(forClientPayments({ payments: [one], jobs_without_payments: [] }, t));
      expect(said).not.toMatch(/Smith|Frame|27[,.]?500|\$/);
    }
    expect(of(one)).toEqual(['2027-03-15 1 笔可以要了吗？']);
  });
});

describe('those still to come', () => {
  const at = (day: string, time = '15:00') => ({ day, time });

  it('leaves out what has passed, by the minute', () => {
    const moments = [at('2027-03-09'), at('2027-03-10'), at('2027-03-11')];
    expect(ahead(moments, '2027-03-10', '14:59')).toEqual([at('2027-03-10'), at('2027-03-11')]);
    expect(ahead(moments, '2027-03-10', '15:00')).toEqual([at('2027-03-11')]);
  });

  it('has the soonest first, and no more than the phone keeps', () => {
    const april = Array.from({ length: 30 }, (_, i) => at(`2027-04-${String(30 - i).padStart(2, '0')}`));
    const kept = ahead(april, '2027-03-10', '10:00');
    expect(kept).toHaveLength(20);
    expect([kept[0].day, kept[19].day]).toEqual(['2027-04-01', '2027-04-20']);
  });

  it('reads the time from the clock of the phone', () => {
    expect(timeOf(new Date(2027, 2, 10, 7, 5))).toBe('07:05');
  });
});
