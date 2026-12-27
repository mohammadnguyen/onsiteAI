import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { JobEntriesUnsupported } from '../api/siteLog';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { entryDayTime, entryFiles, entryIncomplete, entryWriter } from './entryLine';
import type { JobEntries } from './useJobEntries';

/**
 * Every Site Log entry of a job, newest first (DEC-SITELOG-JOB-001), in place
 * of the page's old "notes are coming" box.
 *
 * It tells three things apart that all look like "nothing": there are no
 * entries; they could not be read; and - for anybody but an admin - only
 * their own are listed, so somebody else may well have written one.
 */
export function JobSiteLogList(props: Props) {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  return (
    <View style={s.list}>
      <Text style={s.heading}>{t('siteLog.job.title')}</Text>
      <Entries {...props} />
    </View>
  );
}

type Props = {
  entries: JobEntries;
  myId: string | null;
  /** This user is given only the entries they wrote; undefined: not known. */
  ownOnly: boolean | undefined;
};

function Entries({ entries: { q, rows }, myId, ownOnly }: Props) {
  const s = useScaledStyles(base);
  const { t } = useTranslation();

  if (q.isLoading) return <ActivityIndicator style={s.spinner} testID="job-entries-loading" />;

  const retry = (
    <Pressable
      onPress={() => void q.refetch()}
      disabled={q.isFetching}
      style={s.action}
      accessibilityRole="button"
      testID="job-entries-retry"
    >
      <Text style={[s.actionText, q.isFetching ? s.dim : null]}>{t('common.retry')}</Text>
    </Pressable>
  );

  if (!q.data) {
    const unsupported = q.error instanceof JobEntriesUnsupported;
    return (
      <View style={s.box} testID={unsupported ? 'job-entries-unsupported' : 'job-entries-failed'}>
        <Text style={s.boxText}>
          {t(unsupported ? 'siteLog.job.unsupported' : 'siteLog.job.load_failed')}
        </Text>
        {unsupported ? null : retry}
      </View>
    );
  }

  // "None on this job" could be wrong, and somebody who is given only their
  // own could not tell.
  const none = ownOnly === undefined ? 'empty_unknown' : ownOnly ? 'empty_own' : 'empty';

  const loadMore = async () => {
    // After a failed refresh the first part is read again before the next one
    // is added. Otherwise a list that lacks the newest entries would grow at
    // its other end and, with that read a success, count as up to date.
    if (q.isRefetchError && (await q.refetch()).isError) return;
    await q.fetchNextPage();
  };

  return (
    <>
      {/* The last read failed: the newest may be missing, and what is shown
          may have been corrected or withdrawn since. */}
      {q.isRefetchError ? (
        <View style={s.stale} testID="job-entries-stale">
          <Text style={s.staleText}>{t('siteLog.job.not_refreshed')}</Text>
          {retry}
        </View>
      ) : null}

      {rows.length === 0 ? (
        <View style={s.box} testID="job-entries-empty">
          <Text style={s.boxText}>{t(`siteLog.job.${none}`)}</Text>
        </View>
      ) : ownOnly ? (
        <Text style={s.note} testID="job-entries-own-only">
          {t('siteLog.job.own_only')}
        </Text>
      ) : null}

      {rows.map((e) => {
        const files = entryFiles(e, t);
        const body = e.revision.body_text?.trim();
        const meta = [
          entryDayTime(e.created_at),
          entryWriter(e, myId, t),
          e.revision.internal_location || null,
          // The files are the title when there is no text.
          body ? files : null,
          entryIncomplete(e, t),
        ]
          .filter(Boolean)
          .join(' · ');
        return (
          <Pressable
            key={e.site_log_event_id}
            style={({ pressed }) => [s.row, pressed && s.pressed]}
            onPress={() => router.navigate(`/site-log/${e.site_log_event_id}` as never)}
            accessibilityRole="button"
            testID={`job-entry:${e.site_log_event_id}`}
          >
            <Text style={s.rowText} numberOfLines={2}>
              {body || files || t('siteLog.list.no_text')}
            </Text>
            <Text style={s.rowMeta}>{meta}</Text>
          </Pressable>
        );
      })}

      {q.isFetchingNextPage ? <ActivityIndicator style={s.spinner} /> : null}
      {q.hasNextPage && !q.isFetchingNextPage ? (
        <>
          {/* Said here too: the notice on top is out of sight by now. */}
          {q.isError && !q.isFetching ? (
            <Text style={s.note} testID="job-entries-more-failed">
              {t(q.isRefetchError ? 'siteLog.job.not_refreshed' : 'siteLog.job.more_failed')}
            </Text>
          ) : null}
          <Pressable
            onPress={() => void loadMore()}
            // Asking for more while the list is being read again would cancel
            // that read and keep the old first part.
            disabled={q.isFetching}
            style={s.action}
            accessibilityRole="button"
            testID="job-entries-more"
          >
            <Text style={[s.actionText, q.isFetching ? s.dim : null]}>
              {t('siteLog.job.load_more')}
            </Text>
          </Pressable>
        </>
      ) : null}
    </>
  );
}

const base = StyleSheet.create({
  spinner: { marginVertical: 16 },
  list: { gap: 8 },
  heading: { fontSize: 18, fontWeight: '600', color: tokens.ink },
  box: {
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 14,
    padding: 24,
    backgroundColor: tokens.surface,
  },
  boxText: { fontSize: 13.5, lineHeight: 20, color: tokens.ink2, textAlign: 'center' },
  stale: {
    alignItems: 'center',
    borderWidth: 1,
    borderColor: tokens.warnBorder,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingTop: 10,
    backgroundColor: tokens.warnBg,
  },
  staleText: { fontSize: 13, color: tokens.warnMid, textAlign: 'center' },
  note: { fontSize: 12.5, color: tokens.ink3 },
  row: {
    gap: 4,
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 14,
    padding: 12,
    backgroundColor: tokens.surface,
  },
  pressed: { opacity: 0.6 },
  rowText: { fontSize: 15, color: tokens.ink },
  rowMeta: { fontSize: 12, color: tokens.ink3, fontVariant: ['tabular-nums'] },
  action: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  actionText: { fontSize: 14.5, fontWeight: '600', color: tokens.primary },
  dim: { opacity: 0.4 },
});
