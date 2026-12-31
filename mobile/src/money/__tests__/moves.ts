/**
 * Moving between pages, and the question before something is undone, played
 * by the test. The test file names it in its mocks:
 *
 *   jest.mock('expo-router', () => require('../../money/__tests__/moves').expoRouter);
 *   jest.mock('@react-navigation/native', () => require('../../money/__tests__/moves').navigation);
 *   jest.mock('../../siteLog/dialogs', () => require('../../money/__tests__/moves').dialogs);
 */
import { useEffect } from 'react';

type Prevented = (o: { data: { action: unknown } }) => void;
type Question = { title: string; body: string; confirmLabel: string; onConfirm: () => void };

const goBack = jest.fn();
const router = {
  navigate: jest.fn(),
  push: jest.fn(),
  replace: jest.fn(),
  canGoBack: () => true,
  back: () => {
    moves.guardedWhenLeaving.push(moves.guarded);
    goBack();
  },
};

export const moves = {
  /** What the address says, such as the id. */
  params: {} as Record<string, string>,
  /** The page would ask before it is left. */
  guarded: false,
  /** The same, each time a page went back by itself. */
  guardedWhenLeaving: [] as boolean[],
  /** Try to leave. */
  leave: (() => undefined) as () => void,
  /** Another page is in front now. */
  loseFocus: (() => undefined) as () => void,
  navigate: router.navigate,
  push: router.push,
  back: goBack,
  dispatch: jest.fn(),
  ask: jest.fn<void, [Question]>(),
  reset(params: Record<string, string> = {}): void {
    moves.params = params;
    moves.guarded = false;
    moves.guardedWhenLeaving = [];
    for (const f of [router.navigate, router.push, goBack, moves.dispatch, moves.ask]) f.mockClear();
  },
};

export const expoRouter = {
  router,
  useRouter: () => router,
  useLocalSearchParams: () => moves.params,
  useFocusEffect: (cb: () => () => void) => {
    useEffect(() => {
      moves.loseFocus = cb();
    }, [cb]);
  },
};

export const navigation = {
  usePreventRemove: (on: boolean, onPrevented: Prevented) => {
    moves.guarded = on;
    moves.leave = () => onPrevented({ data: { action: 'back' } });
  },
  useNavigation: () => ({ dispatch: moves.dispatch }),
};

export const dialogs = { confirmDestructive: (question: Question) => moves.ask(question) };
