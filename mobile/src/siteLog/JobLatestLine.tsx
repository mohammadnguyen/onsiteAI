import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { SiteLogEventOut } from '../api/siteLog';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { entryDay, entryHeadline } from './entryLine';

/**
 * The newest Site Log entry of a job, on its card in the Jobs list
 * (DEC-SITELOG-JOB-001). Called the latest entry and given its day: it says
 * what was last written down, never what state the job is in.
 */
export function JobLatestLine({ entry }: { entry: SiteLogEventOut }) {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  return (
    <View style={s.box} testID={`job-latest-${entry.job_id}`}>
      <Text style={s.label}>{t('siteLog.job.latest', { day: entryDay(entry.created_at) })}</Text>
      <Text style={s.text} numberOfLines={1}>
        {entryHeadline(entry, t)}
      </Text>
    </View>
  );
}

const base = StyleSheet.create({
  box: {
    backgroundColor: tokens.surfaceSub,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 2,
  },
  label: { fontSize: 11.5, color: tokens.ink3, fontVariant: ['tabular-nums'] },
  text: { fontSize: 13.5, color: tokens.ink },
});
