/**
 * A page that closes itself after saving, or with its back button. It goes back
 * once, and only while it is the page in front: a tapped reminder can put
 * another one on top of it meanwhile.
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import React from 'react';

jest.mock('expo-router', () => require('../../money/__tests__/moves').expoRouter);

import { moves } from '../../money/__tests__/moves';
import { useOneShotBack } from '../navigation';

let back: () => void;
function Page() {
  back = useOneShotBack('/(tabs)/home' as never);
  return null;
}

let tree: ReactTestRenderer;
beforeEach(() => {
  moves.reset();
  act(() => {
    tree = create(<Page />);
  });
});
afterEach(() => act(() => tree.unmount()));

it('goes back at once, and only once', () => {
  act(() => back());
  act(() => back());
  expect(moves.back).toHaveBeenCalledTimes(1);
});

it('leaves the page on top of it alone, and goes once it is in front again', () => {
  act(() => moves.loseFocus());
  act(() => back());
  expect(moves.back).not.toHaveBeenCalled();
  act(() => moves.regainFocus());
  expect(moves.back).toHaveBeenCalledTimes(1);
  // Nothing is left over from that.
  act(() => moves.loseFocus());
  act(() => moves.regainFocus());
  act(() => back());
  expect(moves.back).toHaveBeenCalledTimes(1);
});

it('stays when it had nothing to close for while another page was on top', () => {
  act(() => moves.loseFocus());
  act(() => moves.regainFocus());
  expect(moves.back).not.toHaveBeenCalled();
  act(() => back());
  expect(moves.back).toHaveBeenCalledTimes(1);
});
