/**
 * The date field with the phone's own calendar. An empty field opens it with
 * today marked, and iOS tells nothing of a tap on the day that is marked
 * already: so today has a button of its own.
 */
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import React, { useState } from 'react';

jest.mock('@react-native-community/datetimepicker', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

import { dateToISO, todayISO } from '../../util/dates';
import { DueDateField } from '../DueDateField';

const chosen = jest.fn();

/** The field in a form that keeps what was chosen. */
function Form({ first = null, sending = false }: { first?: string | null; sending?: boolean }) {
  const [day, setDay] = useState(first);
  return (
    <DueDateField
      value={day}
      disabled={sending}
      onChange={(iso) => {
        chosen(iso);
        setDay(iso);
      }}
    />
  );
}

function draw(form: React.ReactElement): ReactTestRenderer {
  let tree: ReactTestRenderer | undefined;
  act(() => {
    tree = create(form);
  });
  return tree as ReactTestRenderer;
}

/** What carries this name, without the parts it is made of. */
const shown = (tree: ReactTestRenderer, id: string): ReactTestInstance[] =>
  tree.root.findAll((n) => n.props.testID === id && n.parent?.props.testID !== id);
const press = (tree: ReactTestRenderer, id: string) =>
  act(() => shown(tree, id)[0].props.onPress());

beforeEach(() => chosen.mockClear());

it('an empty field can be given today, and the calendar closes', () => {
  const tree = draw(<Form />);
  expect(shown(tree, 'due-date-today')).toHaveLength(0);
  press(tree, 'due-date-pick');
  expect(shown(tree, 'due-date-picker')).toHaveLength(1);
  press(tree, 'due-date-today');
  expect(chosen.mock.calls).toEqual([[todayISO()]]);
  expect(shown(tree, 'due-date-picker')).toHaveLength(0);
  expect(shown(tree, 'due-date-today')).toHaveLength(0);
});

it('with a day in it the calendar stands on that day, and today is tapped there', () => {
  const tree = draw(<Form first="2026-10-17" />);
  press(tree, 'due-date-pick');
  const marked: Date = shown(tree, 'due-date-picker')[0].props.value;
  expect(dateToISO(marked)).toBe('2026-10-17');
  expect(shown(tree, 'due-date-today')).toHaveLength(0);
});

it('taking the day out closes the calendar: today does not come under the finger', () => {
  const tree = draw(<Form first="2026-10-17" />);
  press(tree, 'due-date-pick');
  press(tree, 'due-date-clear');
  expect(chosen.mock.calls).toEqual([[null]]);
  expect(shown(tree, 'due-date-picker')).toHaveLength(0);
  expect(shown(tree, 'due-date-today')).toHaveLength(0);
});

it('takes no day while something is being sent', () => {
  const tree = draw(<Form />);
  press(tree, 'due-date-pick');
  act(() => tree.update(<Form sending />));
  expect(shown(tree, 'due-date-today')[0].props.disabled).toBe(true);
});
