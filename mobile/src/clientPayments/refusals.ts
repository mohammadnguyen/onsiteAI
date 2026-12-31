/**
 * What went wrong, in the reader's language.
 *
 * The server's `detail` starts with a word and a colon ("payment_changed: …").
 * The app shows its own sentence for that word, never the server's English.
 */
import axios from 'axios';
import type { TFunction } from 'i18next';

/** Every word backend/app/services/client_payments can answer with. */
export const REFUSALS = [
  'payment_not_found',
  'receipt_not_found',
  'job_not_found',
  'payment_changed',
  'key_reused',
  'payment_has_money',
  'looks_recorded',
  'received_in_full',
  'below_received',
  'above_outstanding',
  'name_missing',
  'name_too_long',
  'amount_missing',
  'date_in_future',
  'date_too_far',
  'due_before_asked',
] as const;
export type Refusal = (typeof REFUSALS)[number];

function statusOf(error: unknown): number | null {
  return axios.isAxiosError(error) ? (error.response?.status ?? null) : null;
}

export function refusalOf(error: unknown): Refusal | null {
  if (!axios.isAxiosError(error)) return null;
  const detail: unknown = error.response?.data?.detail;
  const word = typeof detail === 'string' ? detail.split(':', 1)[0] : '';
  return REFUSALS.find((r) => r === word) ?? null;
}

/** A server that does not know these routes yet. */
export function notOffered(error: unknown): boolean {
  return statusOf(error) === 404 && refusalOf(error) === null;
}

/** 401 only means that the sign-in ran out and a weak signal kept it from being
 * renewed. When it cannot be renewed at all, the app signs out by itself. */
const UNDECIDED = [401, 408, 429];

/**
 * Did the server decide against it? Then nothing was saved. Anything else (no
 * answer, a server fault, "too busy") leaves it open whether it was, and is
 * only ever answered by sending the very same request again.
 */
export function wasRefused(error: unknown): boolean {
  const status = statusOf(error);
  return status !== null && status >= 400 && status < 500 && !UNDECIDED.includes(status);
}

/**
 * What may be shown of something that was read. An older answer stays while
 * the server cannot be reached, but not once it has said no: the payment is
 * gone, or the reader may not see it any more.
 */
export function shownOf<T>(q: { data: T | undefined; error: unknown }): T | undefined {
  return wasRefused(q.error) ? undefined : q.data;
}

function decision(error: unknown, t: TFunction): string | null {
  const word = refusalOf(error);
  if (word) return t(`clientPayments.refused.${word}`);
  return statusOf(error) === 403 ? t('clientPayments.refused.not_allowed') : null;
}

export function saveProblem(error: unknown, t: TFunction): string {
  if (!wasRefused(error)) return t('clientPayments.not_sure');
  return decision(error, t) ?? t('clientPayments.refused.other');
}

/** Why there is nothing to show. "Could not ask" is never "there is none". */
export function readProblem(error: unknown, t: TFunction): string {
  if (notOffered(error)) return t('clientPayments.unavailable');
  return decision(error, t) ?? t('clientPayments.load_failed');
}
