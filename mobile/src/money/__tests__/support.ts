/** What a test does with a page about money, the way a finger would. */
import { ScrollView, StyleSheet } from 'react-native';
import { act, type ReactTestRenderer } from 'react-test-renderer';

import {
  ADMIN,
  flush,
  linesIn,
  linesOf,
  press,
  shown,
} from '../../siteLog/__tests__/support/screens';
import { addDaysISO, todayISO } from '../../util/dates';

export const BUILDER = { user_id: ADMIN.user_id, full_name: ADMIN.full_name };

/** The ISO day this many days from today. */
export const day = (n: number): string => addDaysISO(todayISO(), n);

/** The same day as a list shows it: "22/12". */
export function shortDay(n: number): string {
  const [, month, date] = day(n).split('-').map(Number);
  return `${date}/${month}`;
}

export const words = (tree: ReactTestRenderer) => linesOf(tree.root).join('\n');
/** The texts in it that are crossed out. */
export const crossedOut = (tree: ReactTestRenderer, id: string): string[] =>
  shown(tree, id)
    .flatMap((n) => n.findAll((x) => x.type === ('Text' as unknown)))
    .filter((x) => StyleSheet.flatten(x.props.style)?.textDecorationLine === 'line-through')
    .flatMap(linesOf);
export const saveLabel = (tree: ReactTestRenderer) => linesIn(tree, 'payment-save').join('');
export const canSave = (tree: ReactTestRenderer) => !shown(tree, 'payment-save')[0].props.disabled;
export const problem = (tree: ReactTestRenderer) => linesIn(tree, 'payment-problem').join('');

export function field(tree: ReactTestRenderer, id: string) {
  const input = shown(tree, id).find((n) => typeof n.props.onChangeText === 'function');
  if (!input) throw new Error(`no field ${id}`);
  return input.props as { value: string; editable: boolean; onChangeText: (t: string) => void };
}

export async function type(tree: ReactTestRenderer, id: string, text: string): Promise<void> {
  if (!field(tree, id).editable) throw new Error(`closed: ${id}`);
  await act(async () => field(tree, id).onChangeText(text));
  await flush();
}

type Calendar = { disabled: boolean; onChange: (event: { type: string }, day: Date) => void };
export const calendar = (tree: ReactTestRenderer, id: string) =>
  shown(tree, id)[0].props as Calendar;

/** Tap a day in an open calendar, whether or not it is closed to taps. */
export async function tapDay(tree: ReactTestRenderer, id: string, iso: string): Promise<void> {
  const [y, m, d] = iso.split('-').map(Number);
  await act(async () => calendar(tree, id).onChange({ type: 'set' }, new Date(y, m - 1, d)));
  await flush();
}

/** Choose a day in the calendar of a field that has one. */
export async function pickDay(tree: ReactTestRenderer, iso: string): Promise<void> {
  await press(tree, 'due-date-pick');
  await tapDay(tree, 'due-date-picker', iso);
}

export async function saveTwiceAtOnce(tree: ReactTestRenderer): Promise<void> {
  const { onPress } = shown(tree, 'payment-save')[0].props;
  await act(async () => {
    onPress();
    onPress();
  });
  await flush();
}

export async function pullDown(tree: ReactTestRenderer): Promise<void> {
  await act(async () => {
    tree.root.findAllByType(ScrollView)[0].props.refreshControl.props.onRefresh();
  });
  await flush();
}
