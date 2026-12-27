import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';

import { useMe } from '../api/hooks/useAuth';
import { useJobs } from '../api/hooks/useJobs';
import type { SiteLogEventOut } from '../api/siteLog';
import { JobPickerSheet } from '../components/JobPickerSheet';
import { useAuthStore } from '../store/auth';
import { tokens } from '../ui/tokens';
import { refreshEntryLists } from './entryLists';
import { linkJob, type LinkOutcome } from './linkJob';

const REASON_MAX_CHARS = 500;

/** A change that was not seen to go through, and the job it was for. */
type NotSaved = {
  kind: Exclude<LinkOutcome['kind'], 'saved' | 'stale'>;
  jobId: string;
};

/**
 * An entry's job and author, on the entry's page (DEC-SITELOG-JOB-001) - the
 * job section a task and a flag already have (src/tasks/TaskJobSection.tsx).
 *
 * An entry is found under its job, so one saved without a job can be given
 * one here: by its author or an admin, once. The page says beforehand that
 * only an admin can change it afterwards. An admin moves an entry that has a
 * job, and says why; the server keeps the reason. A job is never cleared, and
 * only active jobs can be chosen. The server decides all of this again; the
 * page only offers what it will accept.
 */
export function EntryJobSection({ event }: { event: SiteLogEventOut }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: me } = useMe();
  const tokenUserId = useAuthStore((st) => st.userId);
  const myId = me?.user_id ?? tokenUserId;
  const isAdmin = me?.role === 'admin';
  const jobs = useJobs();
  const active = useMemo(() => (jobs.data ?? []).filter((j) => j.status === 'active'), [jobs.data]);
  const nameOf = (id: string | null) => jobs.data?.find((j) => j.job_id === id)?.job_name;

  const [picking, setPicking] = useState(false);
  const [moveTo, setMoveTo] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [notSaved, setNotSaved] = useState<NotSaved | null>(null);

  const jobId = event.job_id;
  const jobName = nameOf(jobId);
  const canPick =
    !event.revision.withdrawn &&
    (isAdmin || (jobId === null && event.author_user_id === myId));
  // Not before the jobs are here: the picker would say there are none.
  const pickDisabled = jobs.data === undefined;
  const canMove = !saving && reason.trim() !== '';

  const closeMove = () => {
    setMoveTo(null);
    setReason('');
  };

  // The entry is on the job that was asked for, however this page came to
  // know: the change had worked after all, or somebody else made it. Then
  // there is nothing left to confirm, and "try again" would be wrong. It is
  // just as wrong for a reader who can no longer choose, because the entry
  // has been put on another job since.
  useEffect(() => {
    if (jobId === null) return;
    if (moveTo === jobId) closeMove();
    if (notSaved?.jobId === jobId) setNotSaved(null);
    else if (notSaved?.kind === 'unconfirmed' && !canPick) {
      setNotSaved({ ...notSaved, kind: 'other_job' });
    }
  }, [jobId, moveTo, notSaved, canPick]);

  const save = async (toJob: string, why: string | null) => {
    if (saving) return;
    const startedUnder = useAuthStore.getState().sessionNonce;
    const eventKey = ['site-log', 'event', event.site_log_event_id];
    setSaving(true);
    setNotSaved(null);
    try {
      const outcome = await linkJob(event.site_log_event_id, toJob, why, startedUnder);
      if (outcome.kind === 'stale') return;

      if (outcome.kind === 'saved' || outcome.kind === 'other_job') {
        // Only the job: this answer does not say who wrote the entry, and its
        // text can be older than what is shown by now (useRevise.ts).
        const { job_id, job_state } = outcome.event;
        qc.setQueryData<SiteLogEventOut>(
          eventKey,
          (prev) => prev && { ...prev, job_id, job_state },
        );
      }
      // Whatever the outcome, and whether or not the user is still here:
      // what this page and the lists hold may be out of date now. Reading the
      // entry again also drops a read that left before the change, which
      // would put the old job back.
      void qc.invalidateQueries({ queryKey: eventKey, exact: true });
      refreshEntryLists(qc);
      // A job archived meanwhile must not be offered again.
      if (outcome.kind === 'refused') void qc.invalidateQueries({ queryKey: ['jobs'], exact: true });
      // Tasks and flags made from this entry say when it is on another job
      // than they are.
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      void qc.invalidateQueries({ queryKey: ['potential-variations'] });

      // The move stays open unless it is saved: trying again must not mean
      // typing the reason again.
      if (outcome.kind === 'saved') closeMove();
      else setNotSaved({ kind: outcome.kind, jobId: toJob });
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={s.wrap} testID="entry-job">
      <View style={s.row}>
        {jobName !== undefined ? (
          <Pressable
            style={s.job}
            onPress={() => router.navigate(`/jobs/${jobId}` as never)}
            accessibilityRole="link"
            hitSlop={8}
            testID="entry-job-open"
          >
            <Text style={s.value}>
              {t('siteLog.detail.job')} <Text style={s.link}>{jobName}</Text>
            </Text>
          </Pressable>
        ) : (
          <Text style={[s.job, s.value]} testID="entry-job-no-name">
            {t(jobId === null ? 'siteLog.detail.unassigned' : 'siteLog.detail.assigned')}
          </Text>
        )}
        {saving ? (
          <ActivityIndicator size="small" testID="entry-job-saving" />
        ) : canPick ? (
          <Pressable
            onPress={() => setPicking(true)}
            disabled={pickDisabled}
            accessibilityRole="button"
            hitSlop={12}
            testID="entry-job-pick"
          >
            <Text style={[s.link, pickDisabled ? s.dim : null]}>
              {t(jobId === null ? 'siteLog.detail.set_job' : 'siteLog.detail.change_job')}
            </Text>
          </Pressable>
        ) : null}
      </View>
      {canPick && jobs.isError && pickDisabled ? (
        <View style={s.row} testID="entry-job-jobs-failed">
          <Text style={[s.job, s.note]}>{t('siteLog.detail.jobs_failed')}</Text>
          <Pressable
            onPress={() => void jobs.refetch()}
            accessibilityRole="button"
            hitSlop={12}
            testID="entry-job-jobs-retry"
          >
            <Text style={s.link}>{t('common.retry')}</Text>
          </Pressable>
        </View>
      ) : null}
      {canPick && jobId === null ? (
        <Text style={s.note} testID="entry-job-hint">
          {t('siteLog.detail.set_job_hint')}
        </Text>
      ) : null}
      {event.author && event.author.user_id !== myId ? (
        <Text style={s.note} testID="entry-author">
          {t('siteLog.detail.written_by', { name: event.author.full_name })}
        </Text>
      ) : null}
      {moveTo !== null ? (
        <View style={s.confirmBox} testID="entry-job-confirm-box">
          <Text style={s.confirmTitle}>
            {t('siteLog.detail.job_move_title', { job: nameOf(moveTo) ?? '' })}
          </Text>
          <TextInput
            value={reason}
            onChangeText={setReason}
            editable={!saving}
            placeholder={t('siteLog.detail.job_move_reason_placeholder')}
            placeholderTextColor={tokens.muted}
            maxLength={REASON_MAX_CHARS}
            style={s.input}
            testID="entry-job-reason"
          />
          <View style={s.buttons}>
            <Pressable
              onPress={() => void save(moveTo, reason.trim())}
              disabled={!canMove}
              accessibilityRole="button"
              hitSlop={12}
              testID="entry-job-confirm"
            >
              <Text style={[s.link, canMove ? null : s.dim]}>
                {t('siteLog.detail.job_move_confirm')}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                closeMove();
                // Not when the outcome is unknown: the move may have worked,
                // and leaving the question does not undo it.
                if (notSaved?.kind !== 'unconfirmed') setNotSaved(null);
              }}
              disabled={saving}
              accessibilityRole="button"
              hitSlop={12}
              testID="entry-job-cancel"
            >
              <Text style={[s.cancel, saving ? s.dim : null]}>{t('common.cancel')}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
      {notSaved !== null ? (
        <Text style={s.message} testID="entry-job-message">
          {t(`siteLog.detail.job_${notSaved.kind}`)}
        </Text>
      ) : null}
      <JobPickerSheet
        visible={picking}
        jobs={active}
        selectedJobId={jobId}
        labelFor={(j) => j.job_name}
        onClose={() => setPicking(false)}
        onSelect={(picked) => {
          setPicking(false);
          if (picked === jobId) return;
          // What became of an earlier choice says nothing about this one.
          setNotSaved(null);
          if (jobId === null) void save(picked, null);
          else setMoveTo(picked);
        }}
      />
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: 6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
  },
  job: { flexShrink: 1 },
  value: { color: tokens.ink, fontSize: 15 },
  link: { color: tokens.primary, fontWeight: '600', fontSize: 15 },
  dim: { opacity: 0.4 },
  note: { color: tokens.ink3, fontSize: 13 },
  message: { color: tokens.warnMid, fontSize: 13 },
  confirmBox: {
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: tokens.line,
    backgroundColor: tokens.surface,
  },
  confirmTitle: { color: tokens.ink, fontWeight: '600' },
  input: {
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: tokens.ink,
    backgroundColor: tokens.surfaceSub,
  },
  buttons: { flexDirection: 'row', gap: 24 },
  cancel: { color: tokens.ink3, fontWeight: '600', fontSize: 15 },
});
