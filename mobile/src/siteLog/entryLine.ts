/**
 * One Site Log entry in a line, for the places that show a job's entries
 * (DEC-SITELOG-JOB-001): the Jobs list, the job page's card, and its list.
 *
 * The day is the day the entry was RECORDED - when it reached the server -
 * in this phone's own time. It is never presented as the day the work
 * happened.
 *
 * Pure: no rendering, no requests.
 */
import type { AuthoredEntry, SiteLogEventOut } from '../api/siteLog';
import { proposedTitleFrom } from '../tasks/proposedTitle';
import { dateToISO, formatDateAU } from '../util/dates';
import { describeMedia } from './summary';

type Translate = (key: string, opts?: { count: number }) => string;

/** The first line that is not blank; without text, what the entry holds. */
export function entryHeadline(e: SiteLogEventOut, t: Translate): string {
  return (
    proposedTitleFrom(e.revision.body_text) ||
    describeMedia(e.attachments, t) ||
    t('siteLog.list.no_text')
  );
}

/** DD/MM, with the year when it is not this year. */
export function entryDay(createdAt: string, now: Date = new Date()): string {
  const at = new Date(createdAt);
  const day = formatDateAU(dateToISO(at));
  return at.getFullYear() === now.getFullYear() ? day.slice(0, 5) : day;
}

/** The day and the time of day, for the full list. */
export function entryDayTime(createdAt: string, now?: Date): string {
  const at = new Date(createdAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${entryDay(createdAt, now)} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** Who wrote it, as the reader would say it. */
export function entryWriter(e: AuthoredEntry, myId: string | null, t: Translate): string {
  return e.author.user_id === myId ? t('siteLog.job.you') : e.author.full_name;
}
