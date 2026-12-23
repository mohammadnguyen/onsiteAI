import axios from 'axios';

import { assignJob, getEvent, relinkJob, type SiteLogEventOut } from '../api/siteLog';
import { useAuthStore } from '../store/auth';

/**
 * Putting an entry on a job, or moving it, and finding out what happened when
 * the answer does not come (DEC-SITELOG-JOB-001). No screen state here: the
 * entry's page calls this and shows the outcome.
 *
 * An entry is put on a job ONCE; after that only an admin can move it. So a
 * lost answer must not read as "it failed": the author would choose again and
 * meet a refusal for something that had worked. Unless the server said no, the
 * entry is read again, and what it says now decides.
 */
export type LinkOutcome =
  /** The entry is on the chosen job - answered, or found so afterwards. */
  | { kind: 'saved'; event: SiteLogEventOut }
  /** It had no job when the page was read, and is on another one now. */
  | { kind: 'other_job'; event: SiteLogEventOut }
  /** The server judged this change and said no. */
  | { kind: 'refused' }
  /** Not seen to be saved (yet). Choosing the same job again is safe. */
  | { kind: 'unconfirmed' }
  /** The account changed meanwhile: nothing to show, nothing to keep. */
  | { kind: 'stale' };

/**
 * Answers that judge nothing: the session ended (401, the shared client's to
 * handle), or "not now" (408, 429). And 409, which only says that the entry
 * no longer is as this page last read it - also what a second try gets when
 * the first one had worked.
 */
const NOT_A_REFUSAL = new Set([401, 408, 409, 429]);

function isRefusal(err: unknown): boolean {
  if (!axios.isAxiosError(err) || !err.response) return false;
  const { status } = err.response;
  return status < 500 && !NOT_A_REFUSAL.has(status);
}

/**
 * `reason` null puts an entry without a job on one; a reason moves an entry
 * that has one. `startedUnder` is the session the user acted in, read before
 * the first await: an answer that arrives under another account is `stale`.
 */
export async function linkJob(
  eventId: string,
  jobId: string,
  reason: string | null,
  startedUnder: number,
): Promise<LinkOutcome> {
  const isStale = () => useAuthStore.getState().sessionNonce !== startedUnder;

  try {
    const event =
      reason === null
        ? await assignJob(eventId, jobId)
        : await relinkJob(eventId, jobId, reason);
    return isStale() ? { kind: 'stale' } : { kind: 'saved', event };
  } catch (err) {
    if (isStale()) return { kind: 'stale' };
    if (isRefusal(err)) return { kind: 'refused' };
  }

  try {
    const event = await getEvent(eventId);
    if (isStale()) return { kind: 'stale' };
    if (event.job_id === jobId) return { kind: 'saved', event };
    if (reason === null && event.job_id !== null) return { kind: 'other_job', event };
  } catch {
    if (isStale()) return { kind: 'stale' };
  }
  return { kind: 'unconfirmed' };
}
