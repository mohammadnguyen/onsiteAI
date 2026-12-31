import type { JobWithDetailPublic } from '../api/hooks/useJobs';
import { contractEnteredFromExGst } from '../util/format';

/** The Job's contract price as the client pays it, or null when it has none. */
export function contractPrice(
  job: Pick<JobWithDetailPublic, 'contract_value_ex_gst' | 'gst_mode'> | undefined,
): { amount: number; withGst: boolean } | null {
  const stored = Number(job?.contract_value_ex_gst ?? 0);
  if (!job || !(stored > 0)) return null;
  const withGst = job.gst_mode === 'inclusive';
  return { amount: contractEnteredFromExGst(stored, withGst), withGst };
}
