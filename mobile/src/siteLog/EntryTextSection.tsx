import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { SiteLogEventOut } from '../api/siteLog';
import { tokens } from '../ui/tokens';
import { CorrectionForm } from './CorrectionForm';
import { entryDayTime, personName } from './entryLine';
import { EntryVersions } from './EntryVersions';
import { useEntryVersions } from './useEntryVersions';
import { useRevise } from './useRevise';

/**
 * An entry's text, on the entry's page (PRODUCT.md, "Correcting and
 * withdrawing"): the newest version, that it was corrected, the versions
 * before it, and for its author or an admin a way to correct it.
 */
export function EntryTextSection({
  event,
  correcting,
  onCorrecting,
  locked,
}: {
  event: SiteLogEventOut;
  /** Held by the page, which offers no withdrawal meanwhile. */
  correcting: boolean;
  onCorrecting: (on: boolean) => void;
  /** No correction can be started now. */
  locked: boolean;
}) {
  const { t } = useTranslation();
  const { myId, mayChange } = useRevise(event);
  const { shown } = useEntryVersions(event);
  const { body_text, created_at, revision_no, withdrawn } = event.revision;

  if (correcting) return <CorrectionForm event={event} onClose={() => onCorrecting(false)} />;

  const isCorrected = revision_no > 1 && !withdrawn;
  const corrected = [
    t('siteLog.versions.corrected', { n: revision_no }),
    entryDayTime(created_at),
    // By whom, when that was somebody other than the writer.
    shown && shown.actor.user_id !== event.author_user_id
      ? personName(shown.actor, myId, t)
      : null,
  ];
  return (
    <View style={s.wrap}>
      {body_text ? (
        <Text style={[s.text, withdrawn ? s.old : null]} testID="detail-body">
          {body_text}
        </Text>
      ) : (
        <Text style={s.none}>{t('siteLog.list.no_text')}</Text>
      )}
      {isCorrected || mayChange ? (
        <View style={s.row}>
          {isCorrected ? (
            <Text style={s.note} testID="entry-corrected">
              {corrected.filter(Boolean).join(' · ')}
            </Text>
          ) : null}
          {mayChange ? (
            <Pressable
              style={s.correct}
              onPress={() => onCorrecting(true)}
              disabled={locked}
              accessibilityRole="button"
              hitSlop={12}
              testID="entry-correct"
            >
              <Text style={[s.link, locked ? s.dim : null]}>{t('siteLog.correct.start')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {revision_no > 1 ? <EntryVersions event={event} myId={myId} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { marginTop: 8, gap: 8 },
  text: { color: tokens.ink, fontSize: 16 },
  old: { color: tokens.ink3 },
  none: { color: tokens.muted },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  note: { color: tokens.ink3, fontSize: 13, flexShrink: 1 },
  // At the right edge, where the job's own "change" is.
  correct: { marginLeft: 'auto' },
  link: { color: tokens.primary, fontWeight: '600', fontSize: 15 },
  dim: { opacity: 0.4 },
});
