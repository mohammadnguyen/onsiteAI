/**
 * What a phone tells a FlatList and a test does not: how high its rows and its
 * content are, and where it was scrolled to. With that the list finds its end
 * by itself, by React Native's own counting, instead of being told by the test.
 */
import { act, type ReactTestRenderer } from 'react-test-renderer';
import { ActivityIndicator, FlatList, ScrollView } from 'react-native';

import { flush, shown } from './screens';

const SCREEN = { width: 390, height: 600 };
const ROW = 69;
const SPINNER = 52;
const NOTICE = 79;

/** `notice` is the testID of what stands at the end after a failure. */
export function phoneWith(tree: ReactTestRenderer, notice: string) {
  let offset = 0;
  let told = 0;
  const list = () => tree.root.findByType(FlatList);
  const box = () => list().findByType(ScrollView).props;
  const height = () =>
    (list().props.data as unknown[]).length * ROW +
    list().findAllByType(ActivityIndicator).length * SPINNER +
    shown(tree, notice).length * NOTICE;

  const measureRows = () => {
    for (const { props } of list().findAll((n) => typeof n.props.onCellLayout === 'function')) {
      const layout = { x: 0, y: props.index * ROW, width: SCREEN.width, height: ROW };
      props.onCellLayout({ nativeEvent: { layout } }, props.cellKey, props.index);
    }
  };
  const scroll = () =>
    box().onScroll({
      nativeEvent: {
        contentOffset: { x: 0, y: offset },
        contentSize: { width: SCREEN.width, height: told },
        layoutMeasurement: SCREEN,
        zoomScale: 1,
      },
      timeStamp: 0,
    });

  /** Draws and measures until nothing changes any more. */
  async function settle(): Promise<void> {
    for (let i = 0; i < 50; i += 1) {
      await flush();
      const now = height();
      if (now === told) return;
      told = now;
      await act(async () => {
        measureRows();
        box().onContentSizeChange(SCREEN.width, now);
        // Shorter than before: a phone does not stay below the end.
        if (offset > now - SCREEN.height) {
          offset = Math.max(0, now - SCREEN.height);
          scroll();
        }
      });
    }
    throw new Error('the list does not come to rest');
  }

  return {
    settle,
    async start(): Promise<void> {
      await act(async () => box().onLayout({ nativeEvent: { layout: { x: 0, y: 0, ...SCREEN } } }));
      await settle();
      // A list that had no rows at first draws more than ten only 50 ms later.
      await act(async () => {
        await new Promise((r) => setTimeout(r, 60));
      });
    },
    /** To the end of what is there now, and staying there. */
    async toTheEnd(): Promise<void> {
      await settle();
      // The rows further down are drawn on the way, so more than one step.
      for (let i = 0; i < 6; i += 1) {
        await act(async () => {
          offset = Math.max(0, told - SCREEN.height);
          scroll();
        });
        await act(async () => measureRows());
      }
      await settle();
    },
  };
}
