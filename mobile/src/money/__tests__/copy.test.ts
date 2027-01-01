/** The words that client payments and pay day share. */
import { LANGUAGES, allWords, askedFor, blanks } from './texts';

it('has the same texts in English and Chinese, with the same blanks to fill', () => {
  expect(blanks('money', 'zh')).toEqual(blanks('money', 'en'));
});

it('has every text the screens ask for', () => {
  const { asked, missing } = askedFor('money');
  expect(asked).toBeGreaterThan(20);
  expect(missing).toEqual([]);
});

it('never says that somebody did not pay, or is owed something', () => {
  const [en, zh] = LANGUAGES.map((language) => allWords('money', language));
  expect(en).not.toMatch(/unpaid|not paid|\bow(e|ed|es|ing)\b|invoice|debt|payroll|salary/i);
  expect(zh).not.toMatch(/没付|未付|欠|应付|应收|应发|发票|工资/);
});
