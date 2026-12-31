/** The words that client payments and pay day share. */
import { askedFor, blanks } from './texts';

it('has the same texts in English and Chinese, with the same blanks to fill', () => {
  expect(blanks('money', 'zh')).toEqual(blanks('money', 'en'));
});

it('has every text the screens ask for', () => {
  const { asked, missing } = askedFor('money');
  expect(asked).toBeGreaterThan(20);
  expect(missing).toEqual([]);
});
