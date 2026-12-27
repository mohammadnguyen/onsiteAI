import axios from 'axios';

import {
  addRevision,
  listRevisions,
  type EntryChange,
  type EntryVersion,
  type RevisionOut,
} from '../api/siteLog';
import { useAuthStore } from '../store/auth';

/**
 * Correcting or withdrawing an entry, and finding out what happened when the
 * answer does not come (PRODUCT.md, "Correcting and withdrawing"). No screen
 * state here: the entry's page calls this and shows the outcome.
 *
 * The server takes a change only on top of the newest version. So sending the
 * same change again is safe, and a refusal for that reason (409) is also what a
 * second try gets when the first one had worked. Unless the server said no, the
 * list of versions is read - it alone says who made which - and decides.
 */
export type ReviseOutcome =
  /** It is in the entry: answered, or found so afterwards. */
  | { kind: 'saved'; newest: RevisionOut }
  | NotDone
  /** The account changed meanwhile: nothing to show, nothing to keep. */
  | { kind: 'stale' };

/** Why a change is not in the entry, or not seen to be. */
export type NotDone =
  /**
   * The entry is no longer as the person saw it: somebody else changed it, or
   * an earlier try of their own did. `newest` may be a withdrawal.
   */
  | { kind: 'changed' | 'earlier_saved'; newest: EntryVersion }
  /** This person may not change it (any more). */
  | { kind: 'not_allowed' }
  /** The server judged the change itself and said no, in its own words. */
  | { kind: 'refused'; detail: string }
  /** The server does not know this request: an older version of it. */
  | { kind: 'unavailable' }
  /** Not seen to be saved (yet). */
  | { kind: 'unconfirmed' };

/**
 * Answers that judge nothing: the session ended (401, the shared client's to
 * handle), "not now" (408, 429), or the entry has a newer version (409).
 */
const JUDGES_NOTHING = new Set([401, 408, 409, 429]);

/**
 * The one 404 the server gives on purpose here. Any other means that the route
 * is not there to answer (the rule of src/tasks/createFlow.ts).
 */
const NOT_FOUND = 'Site log event not found';

/**
 * The entry says already what was sent: the old text was put back after a save
 * without an answer, and that save had not arrived. Nothing went wrong then.
 */
const SAME_TEXT = 'The text is the same as before';

function refusal(err: unknown): NotDone | null {
  if (!axios.isAxiosError(err) || !err.response) return null;
  const { status, data } = err.response;
  if (status >= 500 || JUDGES_NOTHING.has(status)) return null;
  const detail: unknown = data?.detail;
  if (detail === SAME_TEXT) return null;
  if (status === 405 || (status === 404 && detail !== NOT_FOUND)) return { kind: 'unavailable' };
  if (status === 403 || status === 404) return { kind: 'not_allowed' };
  return { kind: 'refused', detail: typeof detail === 'string' ? detail : '' };
}

/** What the versions say about a change made on top of number `basedOn`. */
function judge(
  versions: EntryVersion[],
  change: EntryChange,
  basedOn: number,
  myId: string | null,
): ReviseOutcome {
  const newest = versions[versions.length - 1];
  if (newest === undefined) return { kind: 'unconfirmed' };
  const isNewer = newest.revision_no > basedOn;
  if (!('body_text' in change)) {
    if (!isNewer) return { kind: 'unconfirmed' };
    return { kind: newest.withdrawn ? 'saved' : 'changed', newest };
  }

  // Nothing is left to save when the entry says it already, whoever wrote
  // that and whenever; nor when mine was saved and somebody has changed it
  // since.
  const saysIt = (v: EntryVersion) => !v.withdrawn && v.body_text === change.body_text;
  const mine = versions.some(
    (v) => v.revision_no === basedOn + 1 && v.actor.user_id === myId && saysIt(v),
  );
  if (mine || saysIt(newest)) return { kind: 'saved', newest };
  if (!isNewer) return { kind: 'unconfirmed' };
  return { kind: newest.actor.user_id === myId ? 'earlier_saved' : 'changed', newest };
}

/**
 * `basedOn` is the version the person was looking at. `startedUnder` is the
 * session they acted in, read before the first await: an answer that arrives
 * under another account is `stale`.
 */
export async function reviseEntry(
  eventId: string,
  change: EntryChange,
  basedOn: number,
  reason: string,
  { myId, startedUnder }: { myId: string | null; startedUnder: number },
): Promise<ReviseOutcome> {
  const isStale = () => useAuthStore.getState().sessionNonce !== startedUnder;

  try {
    const { revision } = await addRevision(eventId, change, basedOn, reason);
    return isStale() ? { kind: 'stale' } : { kind: 'saved', newest: revision };
  } catch (err) {
    if (isStale()) return { kind: 'stale' };
    const no = refusal(err);
    if (no !== null) return no;
  }

  try {
    const versions = await listRevisions(eventId);
    return isStale() ? { kind: 'stale' } : judge(versions, change, basedOn, myId);
  } catch {
    return { kind: isStale() ? 'stale' : 'unconfirmed' };
  }
}
