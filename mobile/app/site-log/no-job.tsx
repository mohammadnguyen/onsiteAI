import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { useMe } from '../../src/api/hooks/useAuth';
import { JobEntriesUnsupported } from '../../src/api/siteLog';
import { AuthoredEntryRow } from '../../src/siteLog/AuthoredEntryRow';
import { BackLink } from '../../src/siteLog/BackLink';
import { ListEnd } from '../../src/siteLog/ListEnd';
import { NotRefreshed } from '../../src/siteLog/NotRefreshed';
import { useNoJobEntries } from '../../src/siteLog/useNoJobEntries';
import { useAuthStore } from '../../src/store/auth';
import { useScaledStyles } from '../../src/ui/type';
import { tokens } from '../../src/ui/tokens';

/**
 * The entries without a job (PRODUCT.md, "Entries without a Job"): the builder
 * finds here what anybody saved without one, opens it, and sets its job on the
 * entry's own page. With a job, or withdrawn, it is no longer in this list.
 *
 * Only an admin is shown the way here (NoJobLine). Somebody else who opens the
 * address is given their own entries by the server, and the page says so.
 */
export default function EntriesWithoutJob() {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  const { data: me } = useMe();
  const tokenUserId = useAuthStore((st) => st.userId);
  const { q, rows, next } = useNoJobEntries();
  const isAdmin = me?.role === 'admin';

  return (
    <SafeAreaView style={s.safe} edges={['top']}>
      <View style={s.backRow}>
        <BackLink fallback="/site-log" />
      </View>
      <Text style={s.h1}>{t('siteLog.no_job.title')}</Text>

      {/* Without rows the list itself says that they could not be read. */}
      {q.isRefetchError && rows.length > 0 ? (
        <View style={s.notice}>
          <NotRefreshed q={q} message="siteLog.job.not_refreshed" testID="no-job-stale" />
        </View>
      ) : null}

      <FlatList
        data={rows}
        keyExtractor={(e) => e.site_log_event_id}
        refreshing={q.isRefetching}
        onRefresh={() => q.refetch()}
        onEndReached={next.onEndReached}
        ListHeaderComponent={
          // Whose entries these are; nothing before it is known who is reading.
          me ? (
            <Text style={s.intro} testID="no-job-intro">
              {t(isAdmin ? 'siteLog.no_job.intro' : 'siteLog.job.own_only')}
            </Text>
          ) : null
        }
        ListEmptyComponent={
          q.isLoading ? (
            <ActivityIndicator style={s.spinner} />
          ) : q.error instanceof JobEntriesUnsupported ? (
            <Text style={s.empty} testID="no-job-unsupported">
              {t('siteLog.no_job.unsupported')}
            </Text>
          ) : q.isError ? (
            // "Could not ask" is not "there are none".
            <View style={s.notice}>
              <NotRefreshed
                q={q}
                message="siteLog.job.load_failed"
                action="common.retry"
                testID="no-job-failed"
              />
            </View>
          ) : (
            // "None" would be wrong for somebody who is given only their own.
            <Text style={s.empty} testID="no-job-empty">
              {t(isAdmin ? 'siteLog.no_job.empty' : 'siteLog.job.empty_unknown')}
            </Text>
          )
        }
        ListFooterComponent={<ListEnd q={q} next={next} failedTestID="no-job-more-failed" />}
        renderItem={({ item }) => (
          <View style={s.row}>
            <AuthoredEntryRow
              entry={item}
              myId={me?.user_id ?? tokenUserId}
              list="no-job-entry"
            />
          </View>
        )}
      />
    </SafeAreaView>
  );
}

const base = StyleSheet.create({
  safe: { flex: 1, backgroundColor: tokens.bg },
  backRow: { paddingHorizontal: 8, paddingTop: 4 },
  h1: {
    fontSize: 22,
    fontWeight: '700',
    color: tokens.ink,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 8,
  },
  intro: { paddingHorizontal: 16, paddingBottom: 12, fontSize: 13.5, color: tokens.ink3 },
  notice: { paddingHorizontal: 16, paddingBottom: 10 },
  row: { paddingHorizontal: 16, paddingBottom: 8 },
  empty: {
    fontSize: 14,
    color: tokens.muted,
    textAlign: 'center',
    marginTop: 32,
    paddingHorizontal: 24,
  },
  spinner: { marginVertical: 16 },
});
