import { Pressable, StyleSheet, Text } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import type { AuthoredEntry } from '../api/siteLog';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { entryDayTime, entryFiles, entryIncomplete, entryWriter } from './entryLine';

/**
 * One entry in a list that says who wrote what: all of a job's entries, and
 * the entries without a job. What was written, or what files it holds; below
 * it when it was recorded, by whom, where, and the files. A tap opens it.
 */
export function AuthoredEntryRow({
  entry: e,
  myId,
  list,
}: {
  entry: AuthoredEntry;
  myId: string | null;
  /** Which list this row is in, for its testID. */
  list: 'job-entry' | 'no-job-entry';
}) {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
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
      style={({ pressed }) => [s.row, pressed && s.pressed]}
      // navigate, not push: a double tap must not stack the entry twice.
      onPress={() => router.navigate(`/site-log/${e.site_log_event_id}` as never)}
      accessibilityRole="button"
      testID={`${list}:${e.site_log_event_id}`}
    >
      <Text style={s.text} numberOfLines={2}>
        {body || files || t('siteLog.list.no_text')}
      </Text>
      <Text style={s.meta}>{meta}</Text>
    </Pressable>
  );
}

const base = StyleSheet.create({
  row: {
    gap: 4,
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 14,
    padding: 12,
    backgroundColor: tokens.surface,
  },
  pressed: { opacity: 0.6 },
  text: { fontSize: 15, color: tokens.ink },
  meta: { fontSize: 12, color: tokens.ink3, fontVariant: ['tabular-nums'] },
});
