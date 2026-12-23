import { useState } from 'react';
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
const CHECK_EVERY_MS = 3000;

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
  return typeof detail === 'string' && isJobChanged(status, detail) ? 'job_changed' : 'not_added';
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
  const [askFailed, setAskFailed] = useState(false);

  const q = useQuery({
    queryKey: key,
    queryFn: () => read(eventId),
    // Also while this page's own request is out: its connection may be gone
    // without a sign, and the result be there.
    refetchInterval: ({ state: { data } }) =>
      data?.state === 'reading' || (asking && data?.state !== 'read') ? CHECK_EVERY_MS : false,
  });
  const state = q.data?.state;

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
    setAskFailed(false);
    try {
      const answer = await askForSuggestions(eventId);
      if (isStale()) return;
      // A check in between may have brought the result already, and something
      // may have been decided since: then this answer is the older one.
      const known = qc.getQueryData<SuggestionsOut | null>(key);
      if (known?.state !== 'read') qc.setQueryData(key, answer);
    } catch {
      if (isStale()) return;
      // Seen only if the entry is still unread. Any other state, which the
      // server is asked for now, speaks for itself.
      setAskFailed(true);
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
      qc.setQueryData<SuggestionsOut | null>(
        key,
        (prev) =>
          prev && {
            ...prev,
            suggestions: prev.suggestions.map((s) =>
              s.candidate_id === card.candidate_id
                ? { ...s, status: 'accepted', final_wording: title, record_id: recordId }
                : s,
            ),
          },
      );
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
      const answer = await dismissSuggestion(card.candidate_id);
      if (isStale()) return null;
      qc.setQueryData(key, answer);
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
    loadFailed: q.data === undefined && q.isError,
    reload: () => void q.refetch(),
    reading: asking ? state !== 'read' : state === 'reading',
    readFailed: state === 'failed' || askFailed,
    ask,
    add,
    dismiss,
  };
}