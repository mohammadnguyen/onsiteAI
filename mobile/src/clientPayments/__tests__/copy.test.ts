/**
 * The words about client payments: the same ones in both languages, one for
 * every refusal the server can answer with, and none that the screens ask
 * for and nobody wrote.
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
import { CLIENT_PAYMENTS } from '../area';

it('has the same texts in English and Chinese, with the same blanks to fill', () => {
  expect(blanks('clientPayments', 'zh')).toEqual(blanks('clientPayments', 'en'));
});

it('has every text the screens ask for', () => {
  const { asked, missing } = askedFor('clientPayments');
  expect(asked).toBeGreaterThan(80);
  expect(missing).toEqual([]);
});

it('has its own sentence for every refusal of the server', () => {
  expect(refusalsOf('client_payments')).toEqual([...CLIENT_PAYMENTS.refusals].sort());
  for (const language of LANGUAGES) {
    expect(refusalTexts('clientPayments', language)).toEqual(
      [...CLIENT_PAYMENTS.refusals, 'not_allowed'].sort(),
    );
  }
});

it('never says that a stage is finished, or that the contract allows a claim', () => {
  const [en, zh] = LANGUAGES.map((language) => allWords('clientPayments', language));
  expect(en).not.toMatch(/finished|completed|entitled|allowed to|time to ask/i);
  expect(zh).not.toMatch(/完工|做完|有权|该要/);
  // Nor that it was not paid: it cannot see the bank account.
  expect(en).not.toMatch(/not paid|unpaid|still owe/i);
  expect(zh).not.toMatch(/没付|欠/);
  // Nor what follows from the contract and the list side by side.
  expect(en).not.toMatch(/same as the contract|does not match|short of/i);
  expect(zh).not.toMatch(/和合同一样|对不上/);
  // On the expected day the app asks.
  expect(texts('clientPayments', 'en')['line.question']).toMatch(/\?$/);
  expect(texts('clientPayments', 'zh')['line.question']).toMatch(/？$/);
});
