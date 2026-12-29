/**
 * Site Log capture: the API surface, typed locally.
 *
 * Deliberately not generated from `components['schemas']` — regenerating the
 * OpenAPI types needs a running backend, and the shapes used here are small
 * and stable. They mirror backend/app/schemas/site_log.py.
 */
import { api } from './client';
import { uploadLimits } from '../siteLog/limits';

export type MediaType = 'text' | 'audio' | 'image' | 'document';
export type AttachmentState = 'awaiting_upload' | 'pending' | 'stored' | 'failed';
export type CaptureStatus = 'pending_upload' | 'complete' | 'partial_failed';

export type AttachmentOut = {
  attachment_client_id: string;
  declared_media_type: MediaType;
  declared_size_bytes: number | null;
  state: AttachmentState;
  evidence_id: string | null;
  /**
   * True for the one row the SERVER created to hold the body text as
   * evidence. Optional because an older backend does not send it - and
   * absent must mean "not known", never "guess from the media type": a
   * .txt the user attached is `text` too and must stay listed.
   */
  is_inline_text?: boolean;
};

export type RevisionOut = {
  revision_no: number;
  body_text: string | null;
  internal_location: string | null;
  occurred_at: string | null;
  withdrawn: boolean;
  created_at: string;
};

export type SiteLogEventOut = {
  site_log_event_id: string;
  capture_client_id: string;
  author_user_id: string;
  job_id: string | null;
  job_state: 'confirmed' | 'unassigned';
  capture_status: CaptureStatus;
  created_at: string;
  revision: RevisionOut;
  attachments: AttachmentOut[];
  /**
   * Who wrote it. Sent only by the reads that say so: one entry by id, the
   * lists a job shows, and the entries without a job. The answers to saving
   * and the caller's own list do not carry it, and neither does an older
   * server - so absent means "not known", and an answer without it must not
   * wipe a name already shown.
   */
  author?: SiteLogAuthor;
};

export type SiteLogAuthor = { user_id: string; full_name: string };

/**
 * One version of an entry, with who made it and why. The first one is what was
 * captured, and has no reason.
 */
export type EntryVersion = RevisionOut & { reason: string | null; actor: SiteLogAuthor };

/** A change to a saved entry: a corrected text, or the withdrawal of it all. */
export type EntryChange = { body_text: string } | { withdrawn: true };

/** An entry from a list that says who wrote it: its author is always there. */
export type AuthoredEntry = SiteLogEventOut & { author: SiteLogAuthor };

export type AttachmentDeclare = {
  attachment_client_id: string;
  /**
   * All four classes are declarable by the client. `text` included: the
   * server-owned inline row is reserved by its ID, not by its class, so a
   * picked .txt or .csv is an ordinary attachment that happens to be text.
   * What matters is that this MATCHES what the server derives from the
   * uploaded MIME - see src/siteLog/media.ts.
   */
  declared_media_type: MediaType;
  declared_size_bytes?: number | null;
};

/**
 * The declaration, exactly as first submitted.
 *
 * Kept verbatim in the draft and replayed byte-for-byte: the backend
 * fingerprints the declaration and answers 409 if a replay differs, which is
 * how it refuses to let a retry quietly restate what was captured.
 */
export type Declaration = {
  capture_client_id: string;
  job_id: string | null;
  occurred_at: string | null;
  internal_location: string | null;
  body_text: string | null;
  attachments: AttachmentDeclare[];
};

export async function declareCapture(d: Declaration): Promise<SiteLogEventOut> {
  const r = await api.post<SiteLogEventOut>('/site-log-events', d);
  return r.data;
}

export type LocalFile = { uri: string; name: string; mime: string };

/**
 * How long one attachment upload may take.
 *
 * The shared client's 15 seconds is right for a JSON request and far too
 * short for bytes: a 5 MB photo needs about 40 seconds on a 1 Mbit/s site
 * connection, so every attempt, and every retry, would have timed out on
 * a link that was working.
 *
 * The value travels with the variant, paired with that variant's size cap
 * (`src/siteLog/limits.ts`), because the two bound the same upload: Forey
 * Test allows 50 MiB and waits 300 s, the real Forey allows 25 MiB and
 * waits 180 s. Read per call rather than frozen at import, so a test can
 * exercise both and so the value cannot drift from the cap it belongs to.
 *
 * WHAT THE LONGER WINDOW DOES NOT PROMISE: 50 MiB inside 300 s needs
 * roughly 1.4 Mbit/s sustained, and takes about seven minutes at
 * 1 Mbit/s. A large drawing on weak site cellular will still time out.
 *
 * Bounded on purpose either way: an upload that really is dead has to
 * surface as a timeout, which this flow reads as "we do not know whether
 * it saved" and recovers from by asking the server - never as "it
 * failed", and never as a second record.
 */
export function uploadTimeoutMs(): number {
  return uploadLimits().uploadTimeoutMs;
}

export async function uploadAttachment(
  eventId: string,
  attachmentClientId: string,
  file: LocalFile,
): Promise<AttachmentOut> {
  const form = new FormData();
  // React Native's FormData takes this shape for a file part; the backend
  // reads a single field named `file`.
  form.append('file', {
    uri: file.uri,
    name: file.name,
    type: file.mime,
  } as unknown as Blob);
  const r = await api.put<AttachmentOut>(
    `/site-log-events/${eventId}/attachments/${attachmentClientId}`,
    form,
    {
      headers: { 'Content-Type': 'multipart/form-data' },
      // Per request: the shared client's default is unchanged for
      // everything else.
      timeout: uploadTimeoutMs(),
    },
  );
  return r.data;
}

export async function finalizeCapture(eventId: string): Promise<SiteLogEventOut> {
  const r = await api.post<SiteLogEventOut>(`/site-log-events/${eventId}/finalize`);
  return r.data;
}

/** Put an entry that has no job on one. Its author or an admin, once. */
export async function assignJob(eventId: string, jobId: string): Promise<SiteLogEventOut> {
  const r = await api.post<SiteLogEventOut>(`/site-log-events/${eventId}/assign-job`, {
    job_id: jobId,
  });
  return r.data;
}

/** Move an entry from its job to another. An admin only, and with a reason. */
export async function relinkJob(
  eventId: string,
  jobId: string,
  reason: string,
): Promise<SiteLogEventOut> {
  const r = await api.post<SiteLogEventOut>(`/site-log-events/${eventId}/relink-job`, {
    job_id: jobId,
    reason,
  });
  return r.data;
}

/**
 * Change a saved entry: its author or an admin, and with a reason. Nothing is
 * overwritten, the change becomes a version of its own. `basedOn` is the
 * version the person was looking at: when that is no longer the newest, the
 * server refuses.
 */
export async function addRevision(
  eventId: string,
  change: EntryChange,
  basedOn: number,
  reason: string,
): Promise<SiteLogEventOut> {
  const r = await api.post<SiteLogEventOut>(`/site-log-events/${eventId}/revisions`, {
    expected_revision_no: basedOn,
    reason,
    ...change,
  });
  return r.data;
}

/** Every version of an entry, oldest first, for whoever may read it. */
export async function listRevisions(eventId: string): Promise<EntryVersion[]> {
  const r = await api.get<EntryVersion[]>(`/site-log-events/${eventId}/revisions`);
  return r.data;
}

export async function getEvent(eventId: string): Promise<SiteLogEventOut> {
  const r = await api.get<SiteLogEventOut>(`/site-log-events/${eventId}`);
  return r.data;
}

export const MINE_PAGE_SIZE = 20;

/** The caller's own entries, newest first. Withdrawn ones only when asked for. */
export async function listMine(
  offset = 0,
  limit = MINE_PAGE_SIZE,
  withWithdrawn = false,
): Promise<SiteLogEventOut[]> {
  const r = await api.get<SiteLogEventOut[]>('/site-log-events/mine', {
    params: { offset, limit, ...(withWithdrawn ? { include_withdrawn: true } : null) },
  });
  return r.data;
}

export const JOB_PAGE_SIZE = 20;

/**
 * The answer came from a server that does not know DEC-SITELOG-JOB-001.
 *
 * Such a server lists EVERY author's entries to whoever asks, all at once and
 * without names. Shown, that would put other people's entries in front of
 * somebody who may only list their own. So it is refused here, whole.
 */
export class JobEntriesUnsupported extends Error {}

function allAuthored(entries: SiteLogEventOut[]): AuthoredEntry[] {
  const isAuthored = (e: SiteLogEventOut): e is AuthoredEntry => e.author !== undefined;
  if (!entries.every(isAuthored)) throw new JobEntriesUnsupported();
  return entries;
}

/**
 * The entries on one job, newest first, one page at a time. The server
 * decides whose: an admin gets every author's, anybody else their own.
 */
export async function listJobEntries(
  jobId: string,
  offset = 0,
  limit = JOB_PAGE_SIZE,
): Promise<AuthoredEntry[]> {
  const r = await api.get<SiteLogEventOut[]>(`/jobs/${jobId}/site-log-events`, {
    params: { offset, limit },
  });
  return allAuthored(r.data);
}

/**
 * The entries that are on no job, newest first, one page at a time, by the
 * same rule: everybody's for an admin, their own for anybody else. An older
 * server sends them all at once and without names, and is refused as well.
 */
export async function listWithoutJob(
  offset = 0,
  limit = JOB_PAGE_SIZE,
): Promise<AuthoredEntry[]> {
  const r = await api.get<SiteLogEventOut[]>('/site-log-events/unassigned', {
    params: { offset, limit },
  });
  return allAuthored(r.data);
}

/**
 * The newest entry of each active job, by the same rule: at most one per job,
 * none for a job without one. An older server has no such route and refuses.
 */
export async function listLatestPerJob(): Promise<AuthoredEntry[]> {
  const r = await api.get<SiteLogEventOut[]>('/site-log-events/latest-per-job');
  return allAuthored(r.data);
}

/**
 * Find the record this device already created, by the id it generated.
 *
 * The recovery path for a lost response: the client may not know the server's
 * event id, but it always knows its own capture_client_id.
 */
export async function findMineByCaptureClientId(
  captureClientId: string,
): Promise<SiteLogEventOut | null> {
  const r = await api.get<SiteLogEventOut[]>('/site-log-events/mine', {
    params: { capture_client_id: captureClientId },
  });
  return r.data.length > 0 ? r.data[0] : null;
}

/**
 * The server-owned inline-text row, if this event has one.
 *
 * Identified by elimination rather than by deriving the reserved id: any
 * manifest row the client did not declare belongs to the server. The client
 * must never PUT to it — the backend refuses with 422 `inline_text_reserved`,
 * and the bytes come from revision 1 regardless.
 */
export function serverOwnedAttachmentIds(
  event: SiteLogEventOut,
  declaredIds: string[],
): string[] {
  const mine = new Set(declaredIds);
  return event.attachments
    .filter((a) => !mine.has(a.attachment_client_id))
    .map((a) => a.attachment_client_id);
}
