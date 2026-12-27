import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Chip } from '../ui/kit';
import { tokens } from '../ui/tokens';

/** The server keeps no more. */
const REASON_MAX_CHARS = 500;

const OTHER = 'siteLog.reason.other';

/**
 * Why an entry is changed: one tap for the usual reasons, a line to type for
 * any other. What is kept is the words, as this person read or typed them.
 */
export function ReasonPicker({
  question,
  choices,
  disabled,
  onChange,
}: {
  /** The question and the usual reasons, as i18n keys. */
  question: string;
  choices: readonly string[];
  disabled: boolean;
  /** The reason in words; empty while there is none. */
  onChange: (reason: string) => void;
}) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<string | null>(null);
  const [typed, setTyped] = useState('');

  return (
    <View style={s.wrap}>
      <Text style={s.question}>{t(question)}</Text>
      <View style={s.chips} accessibilityRole="radiogroup">
        {[...choices, OTHER].map((key) => (
          <Chip
            key={key}
            label={t(key)}
            selected={key === picked}
            disabled={disabled}
            accessibilityRole="radio"
            onPress={() => {
              setPicked(key);
              onChange(key === OTHER ? typed.trim() : t(key));
            }}
            testID={`reason:${key.split('.').pop()}`}
          />
        ))}
      </View>
      {picked === OTHER ? (
        <TextInput
          value={typed}
          onChangeText={(text) => {
            setTyped(text);
            onChange(text.trim());
          }}
          editable={!disabled}
          autoFocus
          placeholder={t('siteLog.reason.placeholder')}
          placeholderTextColor={tokens.muted}
          maxLength={REASON_MAX_CHARS}
          style={s.input}
          testID="reason-text"
        />
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: 8 },
  question: { color: tokens.ink2, fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: {
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: tokens.ink,
    backgroundColor: tokens.surfaceSub,
  },
});
