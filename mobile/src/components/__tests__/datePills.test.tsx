/** The day pills: their heading, the weekday in the reader's language, and a
 * day typed as text, where there is no native calendar. */
import { act } from 'react-test-renderer';
import React, { useState } from 'react';

jest.mock('@react-native-community/datetimepicker', () => ({ __esModule: true, default: null }));

import { initI18n, setLanguage } from '../../i18n';
import {
  freshCache,
  linesIn,
  linesOf,
  render,
  shown,
  unmountAll,
} from '../../siteLog/__tests__/support/screens';
import { dateToISO, parseLooseDate, todayISO } from '../../util/dates';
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

/** A form that takes every day it is given, as the real ones do. */
function Form() {
  const [day, setDay] = useState(SUNDAY);
  return <DatePills value={day} onChange={setDay} />;
}
const isoOf = (text: string) => dateToISO(parseLooseDate(text) as Date);

it('a day stays as it is typed, though its beginning is a day already', async () => {
  const tree = await render(<Form />);
  const input = () => shown(tree, 'date-custom-input')[0].props;
  for (const text of ['3', '30', '30/', '30/1', '30/12']) {
    await act(async () => input().onChangeText(text));
    expect(input().value).toBe(text);
  }
  expect(shown(tree, 'date-custom-error')).toHaveLength(0);
  expect(linesIn(tree, 'date-custom')[0]).toMatch(/^30\/12 /);
  expect(isoOf('30/12')).toMatch(/-12-30$/);
});

it('the field stays open though the beginning means today', async () => {
  const tree = await render(<Form />);
  const [, month, day] = todayISO().split('-').map(Number);
  const input = () => shown(tree, 'date-custom-input');
  await act(async () => input()[0].props.onChangeText(`${day}/${month}`));
  expect(input()).toHaveLength(1);
  expect(input()[0].props.value).toBe(`${day}/${month}`);
});
