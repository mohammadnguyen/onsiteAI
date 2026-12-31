import type { PayDayLine } from '../api/payDay';
import { centsOf } from '../money/amounts';

type WithAmount = PayDayLine & { cost: string };

/** The attendance comes to an amount. Without one somebody has to type it, on
 * the worker's own page. */
export function hasAmount(line: PayDayLine): line is WithAmount {
  return line.cost !== null && centsOf(line.cost) > 0;
}

/** Nothing about it wants a closer look: it can be recorded with others. */
export function canBePaidTogether(line: PayDayLine): line is WithAmount {
  return hasAmount(line) && line.paid_before.length === 0;
}
