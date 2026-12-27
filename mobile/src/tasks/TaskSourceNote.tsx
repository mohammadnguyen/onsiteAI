import { StyleSheet, Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';

import { getEvent } from '../api/siteLog';
import type { TaskSource } from '../api/tasks';
import { tokens } from '../ui/tokens';

/**
 * That the entry a task was made from has been corrected or withdrawn since,
 * on the task's page - as a flag's page says it (PvEvidence.tsx). The task
 * itself stays as it was made. Nothing for whom the entry is not readable,
 * and nothing while it could not be read.
 */
export function TaskSourceNote({ source }: { source: TaskSource }) {
  const { t } = useTranslation();
  const entry = useQuery({
    queryKey: ['site-log', 'event', source.site_log_event_id],
    queryFn: () => getEvent(source.site_log_event_id),
    enabled: source.readable,
  });
  const now = entry.data?.revision;
  if (!source.readable || now === undefined || now.revision_no <= source.revision_no) return null;
  return (
    <Text style={s.note} testID="task-source-changed">
      {now.withdrawn
        ? t('tasks.detail.source_withdrawn')
        : t('tasks.detail.source_corrected', { n: now.revision_no })}
    </Text>
  );
}

const s = StyleSheet.create({
  note: { color: tokens.warnMid, fontSize: 13 },
});
