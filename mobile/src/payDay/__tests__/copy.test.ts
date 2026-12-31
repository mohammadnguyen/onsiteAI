/**
 * The words about pay day: the same ones in both languages, one for every
 * refusal the server can answer with, none that the screens ask for and
 * nobody wrote, and none that DEC-PAYDAY-001 keeps out.
 */
import {
  LANGUAGES,
  allWords,
  askedFor,
  blanks,
  refusalsOf,
  refusalTexts,
  texts,
} from '../../money/__tests__/texts';
import { PAY_DAY } from '../area';

const EN = texts('payDay', 'en');
const ZH = texts('payDay', 'zh');

it('has the same texts in English and Chinese, with the same blanks to fill', () => {
  expect(blanks('payDay', 'zh')).toEqual(blanks('payDay', 'en'));
});

it('has every text the screens ask for', () => {
  const { asked, missing } = askedFor('payDay');
  expect(asked).toBeGreaterThan(80);
  expect(missing).toEqual([]);
});

it('has its own sentence for every refusal of the server', () => {
  expect(refusalsOf('pay_day')).toEqual([...PAY_DAY.refusals].sort());
  for (const language of LANGUAGES) {
    expect(refusalTexts('payDay', language)).toEqual([...PAY_DAY.refusals, 'not_allowed'].sort());
  }
});

it('never says what a worker is owed, or that they got too little or too much', () => {
  const [en, zh] = LANGUAGES.map((language) => allWords('payDay', language));
  expect(en).not.toMatch(/\bow(e|ed|es|ing)\b|unpaid|underpaid|overpaid|overdue|short of|too (little|much)/i);
  expect(zh).not.toMatch(/欠|应付|该付|应发|该发|少付|多付|补发|过期/);
  // Nor does it put a name to the pay that has rules of its own.
  expect(en).not.toMatch(/\baward|overtime|allowance|\bleave (pay|balance)|payslip|payroll|salary/i);
  expect(zh).not.toMatch(/加班|津贴|年假|工资条|工资单|薪水/);
});

it('says next to the amounts what is not in them, and that no expense is written', () => {
  expect(EN.note).toMatch(/No tax is taken off and super is not in them/);
  expect(EN.note).toMatch(/writes no expense/);
  expect(ZH.note).toMatch(/没有扣税，也不算 super/);
  expect(ZH.note).toMatch(/不会变成一笔支出/);
});

it('names who, how much and which day on the button that records it', () => {
  for (const words of [EN, ZH]) {
    expect(words['form.record']).toMatch(/{{name}}/);
    expect(words['form.record']).toMatch(/{{amount}}/);
    expect(words['form.record']).toMatch(/{{day}}/);
    expect(words['all.record_other']).toMatch(/{{count}}.*{{amount}}/);
  }
});
