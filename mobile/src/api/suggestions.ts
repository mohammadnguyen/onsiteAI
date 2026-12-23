/**
 * AI suggestions from one Site Log entry (DEC-AI-SUGGEST-001), in the test
 * app only: the API surface, typed locally.
 *
 * Mirrors backend/app/schemas/suggestion.py. Like src/api/tasks.ts, not
 * generated from the OpenAPI types: regenerating them needs a running
 * backend, and these shapes are small.
 *
 * A suggestion is not a record, and nothing here makes it one. Adding it is
 * the ordinary create of a Task or a flag that names it in `ai_candidate_id`
 * (src/suggestions/useEntrySuggestions.ts).
 */
import { api } from './client';

/** A `site_log_fact` is only shown; the other two can be added. */
export type SuggestionKind = 'site_log_fact' | 'task' | 'potential_variation';
export type SuggestionStatus = 'open' | 'accepted' | 'dismissed';
export type ReadingState = 'unread' | 'reading' | 'read' | 'failed' | 'too_long';

/** What the note says beside the wording. Adding a suggestion does not save it. */
export type SuggestionDetails = {
  requester: string | null;
  person: string | null;
  trade: string | null;
  location: string | null;
  when: string | null;
  due: string | null;
  dependency: string | null;
};

export type SuggestionOut = {
  candidate_id: string;
  kind: SuggestionKind;
  /** Becomes the title of the Task or flag, unless it is changed first. */
  wording: string;
  details: SuggestionDetails;
  /** YYYY-MM-DD: the day "tomorrow" was counted from, if such a date is shown. */
  dates_counted_from: string | null;
  status: SuggestionStatus;
  /** The wording it was added with, and the Task or flag made from it. */
  final_wording: string | null;
  record_id: string | null;
};

export type SuggestionsOut = {
  /** False: nothing to show for this entry, and `state` is null. */
  available: boolean;
  state: ReadingState | null;
  max_chars: number;
  suggestions: SuggestionOut[];
};

/**
 * How long the one request may take that has an entry read. The server gives
 * the model 45 seconds; the shared client's 15 would give up before it.
 */
export const READING_TIMEOUT_MS = 55_000;

/** The caller's own suggestions for the entry's current version. */
export async function getSuggestions(eventId: string): Promise<SuggestionsOut> {
  const r = await api.get<SuggestionsOut>(`/site-log-events/${eventId}/suggestions`);
  return r.data;
}

/** Have AI read the entry. Read already, or being read: no second reading. */
export async function askForSuggestions(eventId: string): Promise<SuggestionsOut> {
  const r = await api.post<SuggestionsOut>(`/site-log-events/${eventId}/suggestions`, undefined, {
    timeout: READING_TIMEOUT_MS,
  });
  return r.data;
}

/** "No". It can still be added afterwards. */
export async function dismissSuggestion(candidateId: string): Promise<SuggestionsOut> {
  const r = await api.post<SuggestionsOut>(`/suggestions/${candidateId}/dismiss`);
  return r.data;
}