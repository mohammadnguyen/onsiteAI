/** Which app this is, as the code inside it sees it. */
// `expoConfig` is a non-configurable getter on the real module, so the
// config a build would carry is supplied through a mock instead.
let mockExpoConfig: unknown;
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    get expoConfig() {
      return mockExpoConfig;
    },
  },
}));

import { isForeyTest } from '../variant';

it.each([
  ['Forey Test', { extra: { variant: 'test' } }, true],
  ['Forey', { extra: { variant: 'default' } }, false],
  ['a config without a variant', { extra: {} }, false],
  ['a config without extras', {}, false],
  ['no config at all', null, false],
])('%s', (_, config, expected) => {
  mockExpoConfig = config;
  expect(isForeyTest()).toBe(expected);
});