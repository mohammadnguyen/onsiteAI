import { useState } from 'react';

import type { Saver } from './useSave';

/**
 * What a form decides about: how it stood when the form was opened. The page
 * reads on by itself, so a change from another phone would otherwise be
 * overwritten without a word. This way the server refuses, the form says so,
 * and saving once more is about how it stands then.
 */
export function useSeen<T>(now: T, saver: Saver): T {
  const [opened] = useState(now);
  return saver.problem === null ? opened : now;
}
