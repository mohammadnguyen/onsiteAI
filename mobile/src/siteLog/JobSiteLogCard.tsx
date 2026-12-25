import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { entryDay, entryHeadline, entryWriter } from './entryLine';
import type { JobEntries } from './useJobEntries';

const SHOWN = 5;

/**
 * The newest Site Log entries of a job, at the top of its page
 * (DEC-SITELOG-JOB-001). Nobody puts an entry here: it is on the job because
 * it was saved with it. Without entries - or while they cannot be read -
 * there is no card; the full list behind the tile says which it is.
 *
 * These read as "the latest on this job". Where that may not be so - the last
 * read failed, or this user is given only their own - the card says it.
 */
export function JobSiteLogCard({
  entries: { q, rows },
  myId,
  ownOnly,
  onOpenAll,
}: {
  entries: JobEntries;
  myId: string | null;
  /** This user is given only the entries they wrote. */
  ownOnly: boolean;
  onOpenAll: () => void;
}) {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  if (rows.length === 0) return null;
  return (
    <View style={s.card} testID="job-site-log-card">
      <Pressable
        style={({ pressed }) => [s.head, pressed && s.pressed]}
        onPress={onOpenAll}
        accessibilityRole="button"
        testID="job-site-log-all"
      >
        <Text style={s.title}>{t('siteLog.job.title')}</Text>
        <Text style={s.all}>{t('siteLog.job.view_all')} ›</Text>
      </Pressable>
      {q.isRefetchError ? (
        <Text style={[s.note, s.stale]} testID="job-card-stale">
          {t('siteLog.job.not_refreshed')}
        </Text>
      ) : null}
      {ownOnly ? (
        <Text style={s.note} testID="job-card-own-only">
          {t('siteLog.job.own_only')}
        </Text>
      ) : null}
      {rows.slice(0, SHOWN).map((e) => (
        <Pressable
          key={e.site_log_event_id}
          style={({ pressed }) => [s.row, pressed && s.pressed]}
          // navigate, not push: a double tap must not stack the entry twice.
          onPress={() => router.navigate(`/site-log/${e.site_log_event_id}` as never)}
          accessibilityRole="button"
          testID={`job-card-entry:${e.site_log_event_id}`}
        >
          <Text style={s.line} numberOfLines={1}>
            {entryHeadline(e, t)}
          </Text>
          <Text style={s.meta} numberOfLines={1}>
            {`${entryDay(e.created_at)} ${entryWriter(e, myId, t)}`}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const base = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingTop: 4,
    paddingBottom: 4,
    backgroundColor: tokens.surface,
  },
  head: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  pressed: { opacity: 0.6 },
  title: { fontSize: 13.5, fontWeight: '700', color: tokens.ink },
  all: { fontSize: 13, fontWeight: '600', color: tokens.primary },
  note: { paddingBottom: 8, fontSize: 12.5, color: tokens.ink3 },
  stale: { color: tokens.warnMid },
  row: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: tokens.lineSoft,
  },
  line: { flex: 1, fontSize: 14.5, color: tokens.ink },
  meta: {
    maxWidth: '50%',
    fontSize: 12,
    color: tokens.ink3,
    fontVariant: ['tabular-nums'],
  },
});
