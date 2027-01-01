/**
 * Moving between pages, and the question before something is undone, played
 * by the test. The test file names it in its mocks:
 *
 *   jest.mock('expo-router', () => require('../../money/__tests__/moves').expoRouter);
 *   jest.mock('@react-navigation/native', () => require('../../money/__tests__/moves').navigation);
 *   jest.mock('../../siteLog/dialogs', () => require('../../money/__tests__/moves').dialogs);
 */
import { useEffect, useSyncExternalStore } from 'react';

type Prevented = (o: { data: { action: unknown } }) => void;
type Question = { title: string; body: string; confirmLabel: string; onConfirm: () => void };

const goBack = jest.fn();
const onTheWay = new Set<() => void>();
/** What a page does while it is in front. */
const inFront = new Set<{ start: () => void; stop: () => void }>();
let isInFront = true;
const router = {
  navigate: jest.fn(),
  push: jest.fn(),
  replace: jest.fn(),
  canGoBack: () => true,
  canDismiss: () => false,
  back: () => {
    moves.guardedWhenLeaving.push(moves.guarded);
    goBack();
  },
};

export const moves = {
  /** What the address says, such as the id. */
  params: {} as Record<string, string>,
  /** Where the app is: `['(tabs)', 'home']`. */
  segments: [] as string[],
  arrive(...segments: string[]): void {
    moves.segments = segments;
    onTheWay.forEach((tell) => tell());
  },
  /** The page would ask before it is left. */
  guarded: false,
  /** The same, each time a page went back by itself. */
  guardedWhenLeaving: [] as boolean[],
  /** Try to leave. */
  leave: (() => undefined) as () => void,
  /** Another page is in front now. */
  loseFocus(): void {
    isInFront = false;
    inFront.forEach((page) => page.stop());
  },
  /** And this one is again. */
  regainFocus(): void {
    isInFront = true;
    inFront.forEach((page) => page.start());
  },
  navigate: router.navigate,
  push: router.push,
  replace: router.replace,
  back: goBack,
  dispatch: jest.fn(),
  ask: jest.fn<void, [Question]>(),
  reset(params: Record<string, string> = {}): void {
    moves.params = params;
    moves.segments = [];
    moves.guarded = false;
    moves.guardedWhenLeaving = [];
    isInFront = true;
    const told = [router.navigate, router.push, router.replace, goBack, moves.dispatch, moves.ask];
    for (const f of told) f.mockClear();
  },
};

export const expoRouter = {
  router,
  useRouter: () => router,
  useLocalSearchParams: () => moves.params,
  useSegments: () =>
    useSyncExternalStore(
      (tell) => {
        onTheWay.add(tell);
        return () => onTheWay.delete(tell);
      },
      () => moves.segments,
    ),
  useFocusEffect: (cb: () => void | (() => void)) => {
    useEffect(() => {
      let after: void | (() => void);
      const page = {
        start: () => {
          after = cb();
        },
        stop: () => {
          if (typeof after === 'function') after();
          after = undefined;
        },
      };
      inFront.add(page);
      if (isInFront) page.start();
      return () => {
        inFront.delete(page);
        page.stop();
      };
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
