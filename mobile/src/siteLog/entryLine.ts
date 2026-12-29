/**
 * One Site Log entry in a line, for the places that show a job's entries
 * (DEC-SITELOG-JOB-001): the Jobs list, the job page's card, and its list;
 * and for the list of the entries without a job.
 *
 * The day is the day the entry was RECORDED - when it reached the server -
 * in this phone's own time. It is never presented as the day the work
 * happened.
 *
 * Pure: no rendering, no requests.
 */
import type {
  AttachmentOut,
  AuthoredEntry,
  SiteLogAuthor,
  SiteLogEventOut,
} from '../api/siteLog';
import { proposedTitleFrom } from '../tasks/proposedTitle';
import { dateToISO, formatDateAU } from '../util/dates';
import { describeMedia } from './summary';

type Translate = (key: string, opts?: { count: number }) => string;

/**
 * The first line that is not blank; without text, what the entry holds. One
 * that holds nothing because its files never arrived says that: it was not
 * saved empty.
 */
export function entryHeadline(e: SiteLogEventOut, t: Translate): string {
  return (
    proposedTitleFrom(e.revision.body_text) ||
    entryFiles(e, t) ||
    entryIncomplete(e, t) ||
    t('siteLog.list.no_text')
  );
}

const arrived = (a: AttachmentOut) => a.state === 'stored';

/**
 * The files the entry holds, by kind. Not one that was announced and never
 * arrived: whoever opens the entry would look for it in vain.
 */
export function entryFiles(e: SiteLogEventOut, t: Translate): string | null {
  return describeMedia(e.attachments.filter(arrived), t);
}

/**
 * That a file somebody added is not there. Judged by the files and not by the
 * entry's status, which goes on saying "saving" for good when the phone no
 * longer has the file. The server's own copy of the text is nobody's missing
 * file: the text itself is in the entry.
 */
export function entryIncomplete(e: SiteLogEventOut, t: Translate): string | null {
  const missing = e.attachments.some((a) => a.is_inline_text !== true && !arrived(a));
  return missing ? t('siteLog.job.files_missing') : null;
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

/** A person, as the reader would say it. */
export function personName(who: SiteLogAuthor, myId: string | null, t: Translate): string {
  return who.user_id === myId ? t('siteLog.job.you') : who.full_name;
}

/** Who wrote it. */
export function entryWriter(e: AuthoredEntry, myId: string | null, t: Translate): string {
  return personName(e.author, myId, t);
}
