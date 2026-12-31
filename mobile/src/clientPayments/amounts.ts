/**
 * Amounts of client payments on the phone. The server does the money; here
 * they are only compared, shown and typed. Compared as whole cents: as text
 * "9.00" is more than "10.00", and as fractions 0.1 + 0.2 is not 0.3.
 */
import type { JobWithDetailPublic } from '../api/hooks/useJobs';
import { contractEnteredFromExGst, formatMoney } from '../util/format';

export function centsOf(amount: string | number): number {
  return Math.round(Number(amount) * 100);
}

/** "$27,500", or "$27,500.50" when there are cents. */
export function money(amount: string | number): string {
  return formatMoney(amount).replace(/\.00$/, '');
}

/**
 * What was typed, as the amount to send ("27500.50"), or null when it is not
 * an amount. "$27,500" is one; "27,50" is not: it could mean 2750 or 27.50.
 */
export function typedAmount(text: string): string | null {
  const plain = text.replace(/[\s$]/g, '');
  const grouped = /^\d{1,3}(,\d{3})+(\.\d{0,2})?$/.test(plain);
  const parts = /^(\d{0,10})(?:\.(\d{0,2}))?$/.exec(grouped ? plain.replace(/,/g, '') : plain);
  if (!parts) return null;
  const amount = `${Number(parts[1])}.${(parts[2] ?? '').padEnd(2, '0')}`;
  return centsOf(amount) > 0 ? amount : null;
}

/** An amount as someone would type it, to start a field with: "27500". */
export function amountText(amount: string): string {
  return Number(amount).toFixed(2).replace(/\.00$/, '');
}

/** The Job's contract price as the client pays it, or null when it has none. */
export function contractPrice(
  job: Pick<JobWithDetailPublic, 'contract_value_ex_gst' | 'gst_mode'> | undefined,
): { amount: number; withGst: boolean } | null {
  const stored = Number(job?.contract_value_ex_gst ?? 0);
  if (!job || !(stored > 0)) return null;
  const withGst = job.gst_mode === 'inclusive';
  return { amount: contractEnteredFromExGst(stored, withGst), withGst };
}

/** Equal as far as anyone can tell: the price is kept without GST, and
 * putting it back on can be a cent off. */
export function sameMoney(a: string | number, b: string | number): boolean {
  return Math.abs(centsOf(a) - centsOf(b)) <= 1;
}
