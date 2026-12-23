import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import type { SuggestionDetails, SuggestionStatus } from '../api/suggestions';
import { TITLE_MAX_CHARS, isUsableTitle, titleLength } from '../tasks/proposedTitle';
import { StatusBadge } from '../ui/kit';
import { tokens } from '../ui/tokens';
import { formatDateAU } from '../util/dates';
import type { Card, Problem } from './useEntrySuggestions';

const DETAILS: readonly (keyof SuggestionDetails)[] = [
  'requester',
  'person',
  'trade',
  'location',
  'when',
  'due',
  'dependency',
];

/** Dates in the form the rest of the app shows. The wording is never touched. */
const readable = (value: string): string =>
  value.replace(/\d{4}-\d{2}-\d{2}/g, (day) => formatDateAU(day));

/**
 * One suggested Task or Potential Variation: the wording in full, what the
 * note says beside it, and Add, Edit, No.
 *
 * Add saves the wording and nothing else. No only greys the card: it can
 * still be added, so a slip of the thumb costs nothing. Once added, the card
 * leads to the Task or flag.
 */
export function SuggestionCard({
  card,
  onAdd,
  onDismiss,
}: {
  card: Card;
  onAdd: (wording: string) => Promise<Problem | null>;
  onDismiss: () => Promise<Problem | null>;
}) {
  const { t } = useTranslation();
  // The wording while it is being edited; null while it is only shown.
  const [draft, setDraft] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  // With the state it was about: once the card has moved on, it is settled.
  const [problem, setProblem] = useState<{ text: Problem; about: SuggestionStatus } | null>(null);

  const id = card.candidate_id;
  const isFlag = card.kind === 'potential_variation';
  const head = (
    <View style={s.head}>
      <StatusBadge status={isFlag ? 'pending' : card.kind} label={t(`suggestions.card.${card.kind}`)} />
      {card.status === 'accepted' ? <Text style={s.small}>{t('suggestions.card.added')}</Text> : null}
    </View>
  );

  if (card.status === 'accepted') {
    return (
      <View style={s.card} testID={`suggestion:${id}`}>
        {head}
        <Text style={s.wording}>{card.final_wording ?? card.wording}</Text>
        {card.record_id !== null ? (
          <Action
            label={t(isFlag ? 'suggestions.card.open_flag' : 'suggestions.card.open_task')}
            onPress={() =>
              router.push(`/${isFlag ? 'potential-variations' : 'tasks'}/${card.record_id}` as never)
            }
            testID={`suggestion-open:${id}`}
          />
        ) : null}
      </View>
    );
  }

  const decide = async (send: () => Promise<Problem | null>) => {
    setWorking(true);
    setProblem(null);
    try {
      const text = await send();
      setProblem(text === null ? null : { text, about: card.status });
    } finally {
      setWorking(false);
    }
  };

  const editing = draft !== null;
  const wording = draft ?? card.wording;
  const tooLong = titleLength(wording) > TITLE_MAX_CHARS;
  const details = DETAILS.flatMap((name) => {
    const value = card.details[name];
    return value ? [t(`suggestions.details.${name}`, { value: readable(value) })] : [];
  });

  return (
    <View
      style={[s.card, card.status === 'dismissed' && !editing ? s.dismissed : null]}
      testID={`suggestion:${id}`}
    >
      {head}
      {editing ? (
        <>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            editable={!working}
            autoFocus
            multiline
            // Done closes the keyboard: Add stands below the field.
            submitBehavior="blurAndSubmit"
            returnKeyType="done"
            style={[s.input, tooLong ? s.inputError : null]}
            testID={`suggestion-input:${id}`}
          />
          <Text style={tooLong ? s.error : s.small}>
            {tooLong
              ? t('tasks.new.title_too_long', { max: TITLE_MAX_CHARS })
              : t('suggestions.card.edit_hint')}
          </Text>
        </>
      ) : (
        <Text style={s.wording}>{card.wording}</Text>
      )}
      {details.length > 0 ? <Text style={s.small}>{details.join(' · ')}</Text> : null}
      {card.dates_counted_from !== null ? (
        <Text style={s.small}>
          {t('suggestions.card.counted_from', { date: formatDateAU(card.dates_counted_from) })}
        </Text>
      ) : null}
      {card.status === 'dismissed' ? (
        <Text style={s.small}>{t('suggestions.card.dismissed')}</Text>
      ) : null}
      <View style={s.actions}>
        <Action
          label={t('suggestions.card.add')}
          onPress={() => void decide(() => onAdd(wording))}
          disabled={working || !isUsableTitle(wording)}
          testID={`suggestion-add:${id}`}
        />
        <Action
          label={t(editing ? 'common.cancel' : 'suggestions.card.edit')}
          onPress={() => setDraft(editing ? null : card.wording)}
          disabled={working}
          quiet={editing}
          testID={`suggestion-edit:${id}`}
        />
        {!editing && card.status === 'open' ? (
          <Action
            label={t('suggestions.card.no')}
            onPress={() => void decide(onDismiss)}
            disabled={working}
            quiet
            testID={`suggestion-no:${id}`}
          />
        ) : null}
        {working ? <ActivityIndicator size="small" /> : null}
      </View>
      {problem !== null && problem.about === card.status ? (
        <Text style={s.problem} testID={`suggestion-problem:${id}`}>
          {t(`suggestions.card.${problem.text}`)}
        </Text>
      ) : null}
      {isFlag ? <Text style={s.small}>{t('potentialVariations.disclaimer')}</Text> : null}
    </View>
  );
}

function Action({
  label,
  onPress,
  disabled = false,
  quiet = false,
  testID,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  quiet?: boolean;
  testID: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      hitSlop={{ left: 8, right: 8 }}
      style={s.action}
      testID={testID}
    >
      <Text style={[s.link, quiet ? s.quiet : null, disabled ? s.dim : null]}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  card: {
    gap: 8,
    backgroundColor: tokens.surface,
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 12,
    padding: 12,
  },
  dismissed: { opacity: 0.55 },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  wording: { color: tokens.ink, fontSize: 16 },
  small: { color: tokens.ink3, fontSize: 13 },
  input: {
    minHeight: 64,
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 12,
    padding: 12,
    backgroundColor: tokens.surfaceSub,
    color: tokens.ink,
    fontSize: 16,
    textAlignVertical: 'top',
  },
  inputError: { borderColor: tokens.bad },
  error: { color: tokens.bad, fontSize: 13 },
  problem: { color: tokens.warnMid, fontSize: 13 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 24 },
  action: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  link: { color: tokens.primary, fontWeight: '600', fontSize: 16 },
  quiet: { color: tokens.ink3 },
  dim: { opacity: 0.4 },
});