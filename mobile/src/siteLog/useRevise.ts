import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { useMe } from '../api/hooks/useAuth';
import type { EntryChange, SiteLogEventOut } from '../api/siteLog';
import { useAuthStore } from '../store/auth';
import { refreshEntryLists } from './entryLists';
import { reviseEntry, type ReviseOutcome } from './reviseEntry';

/**
 * Changing an entry from its page: who may, and what the rest of the app has
 * to hear about it afterwards. For the text (CorrectionForm) and for the
 * withdrawal (WithdrawSection).
 */
export function useRevise(event: SiteLogEventOut) {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const tokenUserId = useAuthStore((st) => st.userId);
  const myId = me?.user_id ?? tokenUserId;
  const [saving, setSaving] = useState(false);

  const revise = async (
    change: EntryChange,
    basedOn: number,
    reason: string,
  ): Promise<ReviseOutcome> => {
    const startedUnder = useAuthStore.getState().sessionNonce;
    const eventId = event.site_log_event_id;
    const eventKey = ['site-log', 'event', eventId];
    setSaving(true);
    try {
      const outcome = await reviseEntry(eventId, change, basedOn, reason, { myId, startedUnder });
      if (outcome.kind === 'stale') return outcome;

      if ('newest' in outcome) {
        const { newest } = outcome;
        // Only the version: the answer to a change does not say who wrote the
        // entry. And never an older one over a newer one.
        qc.setQueryData<SiteLogEventOut>(eventKey, (prev) =>
          prev && prev.revision.revision_no < newest.revision_no
            ? { ...prev, revision: newest }
            : prev,
        );
      }
      // Whatever the outcome, and whether or not the user is still here: what
      // this page and the lists hold may be out of date now. Reading the entry
      // again also drops a read that left before the change, which would put
      // the old text back.
      void qc.invalidateQueries({ queryKey: eventKey, exact: true });
      refreshEntryLists(qc);
      // A flag made from this entry says when it has changed since, and has
      // that from the server. (A task's page reads the entry itself.)
      void qc.invalidateQueries({ queryKey: ['potential-variations'] });
      return outcome;
    } finally {
      setSaving(false);
    }
  };

  return {
    myId,
    /** Its author or an admin, until it is withdrawn. The server decides again. */
    mayChange:
      !event.revision.withdrawn && (me?.role === 'admin' || event.author_user_id === myId),
    saving,
    revise,
  };
}
