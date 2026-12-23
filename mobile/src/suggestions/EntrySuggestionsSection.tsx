import { type ReactNode, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useJobs } from '../api/hooks/useJobs';
import type { SiteLogEventOut } from '../api/siteLog';
import type { SuggestionOut } from '../api/suggestions';
import { isForeyTest } from '../config/variant';
import { tokens } from '../ui/tokens';
import { SuggestionCard } from './SuggestionCard';
import { type Card, useEntrySuggestions } from './useEntrySuggestions';

/**
 * "AI suggestions", on a Site Log entry's page (DEC-AI-SUGGEST-001).
 *
 * Forey Test only: the real app draws nothing here and asks its server
 * nothing, whatever that server would answer. Nothing either for an entry
 * that was withdrawn or has no text. AI reads when somebody asks, never by
 * itself, and nothing becomes a Task or a flag before it is added here.
 */
export function EntrySuggestionsSection({ event }: { event: SiteLogEventOut }) {
  const { body_text, withdrawn } = event.revision;
  if (!isForeyTest() || withdrawn || !body_text?.trim()) return null;
  return <Suggestions event={event} />;
}

function Suggestions({ event }: { event: SiteLogEventOut }) {
  const { t } = useTranslation();
  const { view, loadFailed, reload, sending, reading, failure, ask, add, dismiss } =
    useEntrySuggestions(event);

  let body: ReactNode;
  if (loadFailed) {
    body = (
      <>
        <Text style={s.note}>{t('suggestions.load_failed')}</Text>
        <Pill label={t('common.retry')} onPress={reload} testID="suggestions-reload" />
      </>
    );
  } else if (!view?.available) {
    return null;
  } else if (sending || reading) {
    // That one may leave is said only once the server has the request.
    body = (
      <View style={s.row} testID="suggestions-reading">
        <ActivityIndicator size="small" />
        <Text style={[s.note, s.grow]}>{t(`suggestions.${reading ? 'reading' : 'sending'}`)}</Text>
      </View>
    );
  } else if (view.state === 'too_long') {
    body = <Text style={s.note}>{t('suggestions.too_long', { max: view.max_chars })}</Text>;
  } else if (view.state === 'read') {
    body = (
      <Found
        event={event}
        suggestions={view.suggestions}
        onAdd={add}
        onDismiss={dismiss}
      />
    );
  } else {
    body = (
      <>
        {failure !== null ? (
          <Text style={s.note} testID="suggestions-failed">
            {t(`suggestions.${failure}`)}
          </Text>
        ) : null}
        <Pill
          label={t(failure !== null ? 'suggestions.try_again' : 'suggestions.ask')}
          onPress={() => void ask()}
          testID="suggestions-ask"
        />
        <Text style={s.note}>{t('suggestions.ask_note')}</Text>
      </>
    );
  }

  return (
    <View style={s.section} testID="entry-suggestions">
      <Text style={s.title}>{t('suggestions.title')}</Text>
      {body}
    </View>
  );
}

/** What AI found: flags first, then tasks, then what is only shown. */
function Found({
  event,
  suggestions,
  onAdd,
  onDismiss,
}: {
  event: SiteLogEventOut;
  suggestions: SuggestionOut[];
  onAdd: ReturnType<typeof useEntrySuggestions>['add'];
  onDismiss: ReturnType<typeof useEntrySuggestions>['dismiss'];
}) {
  const { t } = useTranslation();
  const jobs = useJobs();
  const [open, setOpen] = useState(false);

  const cards = (['potential_variation', 'task'] as const).flatMap((kind) =>
    suggestions.filter((x): x is Card => x.kind === kind),
  );
  const facts = suggestions.filter((x) => x.kind === 'site_log_fact');
  const jobName = jobs.data?.find((j) => j.job_id === event.job_id)?.job_name;

  let where = t('suggestions.no_job');
  if (event.job_id !== null) {
    where = jobName ? t('suggestions.job', { job: jobName }) : t('suggestions.job_unnamed');
  }

  return (
    <>
      {cards.length === 0 ? (
        <Text style={s.note} testID="suggestions-none">
          {t('suggestions.none')}
        </Text>
      ) : null}
      {cards.some((c) => c.status !== 'accepted') ? (
        <Text style={s.note} testID="suggestions-job">
          {where}
        </Text>
      ) : null}
      {cards.map((card) => (
        <SuggestionCard
          key={card.candidate_id}
          card={card}
          onAdd={(wording) => onAdd(card, wording)}
          onDismiss={() => onDismiss(card)}
        />
      ))}
      {facts.length > 0 && cards.length > 0 ? (
        <Pressable
          onPress={() => setOpen(!open)}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          hitSlop={8}
          style={s.row}
          testID="suggestions-facts-toggle"
        >
          <Text style={[s.note, s.shrink]}>{t('suggestions.more_facts', { n: facts.length })}</Text>
          <Text style={s.link}>{t(open ? 'suggestions.hide' : 'suggestions.show')}</Text>
        </Pressable>
      ) : null}
      {facts.length > 0 && cards.length === 0 ? (
        <Text style={s.note}>{t('suggestions.facts')}</Text>
      ) : null}
      {open || cards.length === 0
        ? facts.map((fact) => (
            <Text key={fact.candidate_id} style={s.fact} testID={`suggestion-fact:${fact.candidate_id}`}>
              {`• ${fact.wording}`}
            </Text>
          ))
        : null}
    </>
  );
}

function Pill({ label, onPress, testID }: { label: string; onPress: () => void; testID: string }) {
  return (
    <Pressable style={s.pill} onPress={onPress} accessibilityRole="button" testID={testID}>
      <Text style={s.pillText}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  section: { marginTop: 12, gap: 8 },
  title: { color: tokens.ink, fontWeight: '700', fontSize: 16 },
  note: { color: tokens.ink3, fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  link: { color: tokens.primary, fontWeight: '600', fontSize: 13 },
  fact: { color: tokens.ink2, fontSize: 14 },
  pill: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: tokens.selBorder,
    backgroundColor: tokens.sel,
    borderRadius: 999,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  pillText: { color: tokens.selText, fontWeight: '600' },
});