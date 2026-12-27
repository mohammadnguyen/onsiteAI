import { type ReactNode, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { EntryVersion, SiteLogEventOut } from '../api/siteLog';
import { tokens } from '../ui/tokens';
import { entryDayTime, personName } from './entryLine';
import { useEntryVersions } from './useEntryVersions';

/**
 * Every version of a corrected or withdrawn entry, newest first, for everybody
 * who may read the entry (PRODUCT.md, "Correcting and withdrawing"). Closed
 * until it is asked for.
 */
export function EntryVersions({ event, myId }: { event: SiteLogEventOut; myId: string | null }) {
  const { t } = useTranslation();
  const { versions } = useEntryVersions(event);
  const [open, setOpen] = useState(false);

  let list: ReactNode = null;
  if (open && versions.data) {
    list = [...versions.data]
      .reverse()
      .map((v) => <VersionCard key={v.revision_no} version={v} myId={myId} />);
  } else if (open && versions.isFetching) {
    list = <ActivityIndicator size="small" testID="entry-versions-loading" />;
  } else if (open) {
    list = (
      <View style={s.row} testID="entry-versions-failed">
        <Text style={s.caption}>{t('siteLog.versions.load_failed')}</Text>
        <Pressable
          onPress={() => void versions.refetch()}
          accessibilityRole="button"
          hitSlop={12}
          testID="entry-versions-retry"
        >
          <Text style={s.link}>{t('common.retry')}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={s.wrap}>
      <Pressable
        style={s.toggle}
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        hitSlop={8}
        testID="entry-versions-toggle"
      >
        <Text style={s.link}>{t(open ? 'siteLog.versions.hide' : 'siteLog.versions.show')}</Text>
      </Pressable>
      {list}
    </View>
  );
}

/** One version: which, whose, when and why, and what it said. */
export function VersionCard({ version, myId }: { version: EntryVersion; myId: string | null }) {
  const { t } = useTranslation();
  const n = version.revision_no;
  const caption = [
    t(n === 1 ? 'siteLog.versions.original' : 'siteLog.versions.number', { n }),
    version.withdrawn ? t('siteLog.versions.withdrawal') : null,
    personName(version.actor, myId, t),
    entryDayTime(version.created_at),
    version.reason,
  ];
  return (
    <View style={s.card} testID={`entry-version:${n}`}>
      <Text style={s.caption}>{caption.filter(Boolean).join(' · ')}</Text>
      {/* A withdrawal changes nothing of the text: not said twice. */}
      {version.withdrawn ? null : (
        <Text style={version.body_text ? s.text : s.none}>
          {version.body_text || t('siteLog.list.no_text')}
        </Text>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: 8 },
  toggle: { alignSelf: 'flex-start' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16 },
  link: { color: tokens.primary, fontWeight: '600', fontSize: 14 },
  card: {
    gap: 6,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: tokens.line,
    backgroundColor: tokens.surface,
  },
  caption: { color: tokens.ink3, fontSize: 13, flexShrink: 1 },
  text: { color: tokens.ink, fontSize: 15 },
  none: { color: tokens.muted },
});
