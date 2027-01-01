/**
 * The words about the reminder: the same ones in both languages, none that the
 * app asks for and nobody wrote, and nothing on a locked phone that is nobody
 * else's business (DEC-PAYDAY-001, DEC-CLIENT-PAY-001).
 */
import { LANGUAGES, allWords, askedFor, blanks, texts } from '../../money/__tests__/texts';

it('has the same texts in English and Chinese, with the same blanks to fill', () => {
  expect(blanks('reminders', 'zh')).toEqual(blanks('reminders', 'en'));
});

it('has every text the app asks for', () => {
  const { asked, missing } = askedFor('reminders');
  expect(asked).toBeGreaterThan(12);
  expect(missing).toEqual([]);
});

it('fills nothing into a reminder but how many client payments', () => {
  const filled = Object.entries(blanks('reminders', 'en')).filter(([key]) =>
    key.startsWith('notice.'),
  );
  expect(Object.fromEntries(filled)).toEqual({
    'notice.payDay.title': [],
    'notice.payDay.body': [],
    'notice.clientPayments.title': [],
    'notice.clientPayments.body': ['{{parts}}'],
  });
  for (const language of LANGUAGES) {
    for (const key of ['home.overdue_other', 'home.question_other']) {
      expect(texts('clientPayments', language)[key]).toMatch(/{{count}}/);
      expect(texts('clientPayments', language)[key]).not.toMatch(/{{(?!count)/);
    }
  }
});

it('says next to each switch what a locked phone does not show', () => {
  for (const kind of ['payDay', 'clientPayments']) {
    expect(texts('reminders', 'en')[`about.${kind}`]).toMatch(/no names and no amounts/);
    expect(texts('reminders', 'zh')[`about.${kind}`]).toMatch(/不显示名字和金额/);
  }
});

it('never says that somebody did not pay', () => {
  const [en, zh] = LANGUAGES.map((language) => allWords('reminders', language));
  expect(en).not.toMatch(/unpaid|not paid|\bow(e|ed|es|ing)\b/i);
  expect(zh).not.toMatch(/没付|未付|欠/);
});
