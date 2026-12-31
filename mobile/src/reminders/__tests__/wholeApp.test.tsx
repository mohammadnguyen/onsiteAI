/**
 * The reminder in the app as it starts: the real root layout, with the pay day
 * settings as the page that is open. Whoever is not signed in leaves nothing on
 * the phone.
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import React from 'react';

jest.mock('expo-notifications', () => require('./iphone').notifications);
jest.mock('expo-router', () => {
  const Stack = () => {
    const Page = require('../../../app/pay-day/settings').default;
    return <Page />;
  };
  Stack.Screen = () => null;
  return { ...require('../../money/__tests__/moves').expoRouter, Stack };
});
jest.mock('@react-navigation/native', () => require('../../money/__tests__/moves').navigation);
jest.mock('../../siteLog/dialogs', () => require('../../money/__tests__/moves').dialogs);
jest.mock('react-native-safe-area-context', () => {
  const alone = ({ children }: { children: unknown }) => children;
  return { SafeAreaProvider: alone, SafeAreaView: alone };
});
jest.mock('@react-native-community/datetimepicker', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../../api/client', () => require('../../siteLog/__tests__/support/fakeServer'));

import { queryClient } from '../../api/queryClient';
import { moves } from '../../money/__tests__/moves';
import { day } from '../../money/__tests__/support';
import { NOW, payDay, payList } from '../../payDay/__tests__/support';
import { server } from '../../siteLog/__tests__/support/fakeServer';
import { ADMIN, flush, shown, signIn } from '../../siteLog/__tests__/support/screens';
import { useAuthStore } from '../../store/auth';
import RootLayout from '../../../app/_layout';
import { iphone } from './iphone';

let tree: ReactTestRenderer;
async function start(hydrate: () => void): Promise<void> {
  useAuthStore.setState({
    hydrate: async () => {
      hydrate();
      useAuthStore.setState({ hydrated: true });
    },
  });
  await act(async () => {
    tree = create(<RootLayout />);
  });
  await settle();
}

async function settle(): Promise<void> {
  await flush();
  await act(async () => {
    // The phone's storage writes on a timer (jest.setup.js).
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  for (let i = 0; i < 5; i += 1) await flush();
}

// The app forgets what it read after some minutes. A timer for that would keep
// the test run open.
const { queries } = queryClient.getDefaultOptions();
queryClient.setDefaultOptions({ queries: { ...queries, gcTime: Infinity } });

beforeEach(() => {
  moves.reset();
  server.reset();
  iphone.reset();
  server.on(NOW, () => payDay(payList(2, []), { coming: [day(2), day(9)] }));
});
afterEach(() => {
  act(() => tree.unmount());
  queryClient.clear();
});

it('is planned while somebody is signed in, and gone once nobody is', async () => {
  await start(() => signIn(ADMIN));
  await act(async () => moves.arrive('pay-day', 'settings'));
  await act(async () => shown(tree, 'remind-switch')[0].props.onValueChange(true));
  await settle();
  expect(iphone.moments()).toEqual([`${day(2)} 15:00`, `${day(9)} 15:00`]);

  // The server ended the session, or somebody signed out.
  await act(async () => useAuthStore.setState({ accessToken: null, userId: null }));
  await settle();
  expect(moves.replace).toHaveBeenCalledWith('/(auth)/login');
  expect(iphone.moments()).toEqual([]);
});

it('starts without any on a phone where nobody is signed in', async () => {
  iphone.status = 'granted';
  iphone.onLockScreen = [`payDay:${day(-1)}T15:00`];
  await start(() => useAuthStore.setState({ accessToken: null, userId: null }));
  expect(moves.replace).toHaveBeenCalledWith('/(auth)/login');
  expect(iphone.onLockScreen).toEqual([]);
});
