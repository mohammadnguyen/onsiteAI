import type { PayDayLine } from '../api/payDay';
import { centsOf } from '../money/amounts';

/** There is an amount to record as it stands. Without one somebody has to
 * type it, on the worker's own page. */
export function canBePaidTogether(line: PayDayLine): line is PayDayLine & { cost: string } {
  return line.cost !== null && centsOf(line.cost) > 0;
}
