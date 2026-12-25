import { useEffect, useState } from 'react';
import axios from 'axios';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { createPotentialVariation } from '../api/potentialVariations';
import type { SiteLogEventOut } from '../api/siteLog';
import {
  askForSuggestions,
  dismissSuggestion,
  getSuggestions,
  type SuggestionOut,
  type SuggestionsOut,
} from '../api/suggestions';
import { createTask } from '../api/tasks';
import { isJobChanged } from '../potentialVariations/createFlow';
import { useAuthStore } from '../store/auth';

/** How often the server is asked while an entry is being read. */
const CHECK_EVERY_MS = 2000;

/** A suggestion a person decides about. Plain facts are only shown. */
export type Card = SuggestionOut & { kind: 'task' | 'potential_variation' };

/** Why a decision is not seen to be saved: a text under `suggestions.card`. */
export type Problem = 'unconfirmed' | 'job_changed' | 'not_added';

const statusOf = (err: unknown): number | undefined =>
  axios.isAxiosError(err) ? err.response?.status : undefined;

/**
 * Null is "nothing to show": the server does not offer this, or this person
 * may no longer read the entry. As an answer it also replaces what an earlier
 * read left on the page - a read that merely failed does not.
 */
async function read(eventId: string): Promise<SuggestionsOut | null> {
  try {
    return await getSuggestions(eventId);
  } catch (err) {
    if (statusOf(err) === 404) return null;
    throw err;
  }
}

/**
 * The ordinary create, with the suggestion named. Its id is the request's key
 * as well, so sending it again can never make a second record. Nothing but
 * the wording is taken over: no assignee, no due date.
 */
async function create(event: SiteLogEventOut, card: Card, title: string): Promise<string> {
  const body = { create_client_id: card.candidate_id, ai_candidate_id: card.candidate_id, title };
  if (card.kind === 'task') {
    const task = await createTask(event.site_log_event_id, {
      ...body,
      assignee_user_id: null,
      due_date: null,
    });
    return task.task_id;
  }
  // A flag pins the version and the job (or none) that are on the screen.
  const flag = await createPotentialVariation(event.site_log_event_id, {
    ...body,
    source_revision_no: event.revision.revision_no,
    job_id: event.job_id,
  });
  return flag.potential_variation_id;
}

/** No answer, or one that judges nothing: it may have been added all the same. */
function problemWith(err: unknown): Problem {
  const status = statusOf(err);
  if (status === undefined || status >= 500 || [401, 408, 429].includes(status)) {
    return 'unconfirmed';
  }
  const detail: unknown = axios.isAxiosError(err) ? err.response?.data?.detail : null;
  if (typeof detail !== 'string') return 'not_added';
  // Sent before with another wording, and saved then: "not added" would be wrong.
  if (detail.startsWith('create_client_id reused')) return 'unconfirmed';
  return isJobChanged(status, detail) ? 'job_changed' : 'not_added';
}

/**
 * One entry's suggestions, and what a person can do about them
 * (DEC-AI-SUGGEST-001).
 *
 * The server's state decides what the page shows. The phone keeps nothing: a
 * request without an answer is settled by asking the server again, and doing
 * the same thing twice does no harm there.
 */
export function useEntrySuggestions(event: SiteLogEventOut) {
  const qc = useQueryClient();
  const eventId = event.site_log_event_id;
  const key = ['suggestions', eventId, event.revision.revision_no];
  const [asking, setAsking] = useState(false);
  const [noAnswer, setNoAnswer] = useState(false);

  const q = useQuery({
    queryKey: key,
    queryFn: () => read(eventId),
    // Also while this page's own request is out: its connection may be gone
    // without a sign, and the result be there.
    refetchInterval: ({ state: { data } }) =>
      data?.state === 'reading' || (asking && data?.state !== 'read') ? CHECK_EVERY_MS : false,
  });
  const state = q.data?.state;

  // From here on the server's state tells how it went, not our own request:
  // its answer may be lost, and "Sending" would come back.
  useEffect(() => {
    if (state === 'reading') setAsking(false);
  }, [state]);

  /** One suggestion as it is now. The others may be newer and stay as they are. */
  const replace = (id: string, now: Partial<SuggestionOut>) =>
    qc.setQueryData<SuggestionsOut | null>(
      key,
      (prev) =>
        prev && {
          ...prev,
          suggestions: prev.suggestions.map((s) => (s.candidate_id === id ? { ...s, ...now } : s)),
        },
    );

  /** The suggestions, and the entry they belong to, as the server has them now. */
  const reread = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: key, exact: true }),
      qc.invalidateQueries({ queryKey: ['site-log', 'event', eventId], exact: true }),
    ]);

  /** True once another account is signed in: nothing here is theirs to see. */
  const sessionGuard = () => {
    const startedUnder = useAuthStore.getState().sessionNonce;
    return () => useAuthStore.getState().sessionNonce !== startedUnder;
  };

  const ask = async (): Promise<void> => {
    const isStale = sessionGuard();
    setAsking(true);
    setNoAnswer(false);
    try {
      const answer = await askForSuggestions(eventId);
      if (isStale()) return;
      // A check in between may have brought the result already, and something
      // may have been decided since: then this answer is the older one. One
      // that found nothing to show (any more) stands as well.
      const known = qc.getQueryData<SuggestionsOut | null>(key);
      if (!known?.available || known.state === 'read') return;
      // A check still on its way is older than this answer.
      await qc.cancelQueries({ queryKey: key, exact: true });
      if (!isStale()) qc.setQueryData(key, answer);
    } catch {
      if (isStale()) return;
      // Seen only if the entry is still unread. Any other state, which the
      // server is asked for now, speaks for itself.
      setNoAnswer(true);
      await reread();
    } finally {
      setAsking(false);
    }
  };

  /** Null once it is added. */
  const add = async (card: Card, wording: string): Promise<Problem | null> => {
    const isStale = sessionGuard();
    const title = wording.trim();
    let problem: Problem | null = null;
    try {
      const recordId = await create(event, card, title);
      if (isStale()) return null;
      replace(card.candidate_id, { status: 'accepted', final_wording: title, record_id: recordId });
    } catch (err) {
      if (isStale()) return null;
      problem = problemWith(err);
    }
    // The list below, too: the record may exist although no answer came.
    void qc.invalidateQueries({
      queryKey: [card.kind === 'task' ? 'tasks' : 'potential-variations'],
    });
    const known = reread();
    if (problem) await known;
    return problem;
  };

  /** "No". Null once it is saved. */
  const dismiss = async (card: Card): Promise<Problem | null> => {
    const isStale = sessionGuard();
    try {
      const { suggestions } = await dismissSuggestion(card.candidate_id);
      if (isStale()) return null;
      const mine = suggestions.find((s) => s.candidate_id === card.candidate_id);
      if (mine) replace(card.candidate_id, mine);
      void reread();
      return null;
    } catch {
      if (!isStale()) await reread();
      return 'unconfirmed';
    }
  };

  return {
    /** Null or not `available`: draw nothing. Undefined: not known yet. */
    view: q.data,
    /** Stays while it is tried again, until something is known. */
    loadFailed: q.data === undefined && q.errorUpdateCount > 0,
    reload: () => void q.refetch(),
    /** Asked, and not yet known to have reached the server. */
    sending: asking && state !== 'reading' && state !== 'read',
    reading: state === 'reading',
    /** The last try: failed on the server, or nothing is known about it. A
     *  "failed" from before that try, with no newer word, says nothing. */
    failure:
      state === 'failed' && !(noAnswer && q.isError)
        ? ('failed' as const)
        : noAnswer
          ? ('no_answer' as const)
          : null,
    ask,
    add,
    dismiss,
  };
}