/** The day pills: their heading, and the weekday in the reader's language. */
import React from 'react';

jest.mock('@react-native-community/datetimepicker', () => ({ __esModule: true, default: null }));

import { initI18n, setLanguage } from '../../i18n';
import {
  freshCache,
  linesIn,
  linesOf,
  render,
  unmountAll,
} from '../../siteLog/__tests__/support/screens';
import { DatePills } from '../DatePills';

// A Sunday, and long gone: neither today nor yesterday.
const SUNDAY = '2026-07-12';

beforeAll(async () => {
  await initI18n();
});
beforeEach(() => {
  freshCache();
});
afterEach(unmountAll);

it.each([
  ['en', '12/07 Sun', 'Date:'],
  ['zh', '12/07 周日', '日期：'],
] as const)('in %s', async (language, pill, heading) => {
  await setLanguage(language);
  const usual = await render(<DatePills value={SUNDAY} onChange={jest.fn()} />);
  expect(linesIn(usual, 'date-custom')).toEqual([pill]);
  expect(linesOf(usual.root)).toContain(heading);

  const bare = await render(<DatePills value={SUNDAY} onChange={jest.fn()} bare />);
  expect(linesOf(bare.root)).not.toContain(heading);
  expect(linesIn(bare, 'date-custom')).toEqual([pill]);
});
