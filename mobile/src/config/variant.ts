import Constants from 'expo-constants';

/**
 * Is this Forey Test (ADR-005), and not the real Forey?
 *
 * For what only the test app may draw. A variant that cannot be read counts
 * as the real app: something missing in the test app is noticed and harmless,
 * something extra in the real one is not.
 */
export function isForeyTest(): boolean {
  const extra = Constants.expoConfig?.extra as { variant?: string } | undefined;
  return extra?.variant === 'test';
}