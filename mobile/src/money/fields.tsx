import type { ReactNode } from 'react';
import { StyleSheet, Text, TextInput, View, type KeyboardTypeOptions } from 'react-native';
import { useTranslation } from 'react-i18next';

import { PrimaryButton } from '../ui/kit';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { typedAmount } from './amounts';
import type { Saver } from './useSave';

type Below = {
  /** Worth knowing. */
  note?: string | null;
  /** Wrong; stands in place of the note. */
  problem?: string | null;
};

/** A field: its label above it, and what is wrong or worth knowing below. */
export function Field({ label, note, problem, children }: Below & { label?: string; children: ReactNode }) {
  const s = useScaledStyles(base);
  const below = problem ?? note;
  return (
    <View style={s.field}>
      {label ? <Text style={s.label}>{label}</Text> : null}
      {children}
      {below ? <Text style={problem ? s.problem : s.note}>{below}</Text> : null}
    </View>
  );
}

type TypedProps = Below & {
  label: string;
  value: string;
  onChange: (text: string) => void;
  disabled: boolean;
  testID: string;
};

export function TextField({
  placeholder,
  keyboard,
  value,
  onChange,
  disabled,
  testID,
  ...rest
}: TypedProps & { placeholder?: string; keyboard?: KeyboardTypeOptions }) {
  const s = useScaledStyles(base);
  return (
    <Field {...rest}>
      <TextInput
        value={value}
        onChangeText={onChange}
        editable={!disabled}
        placeholder={placeholder}
        placeholderTextColor={tokens.muted}
        keyboardType={keyboard}
        accessibilityLabel={rest.label}
        style={[s.input, rest.problem ? s.inputProblem : null, disabled ? s.dim : null]}
        testID={testID}
      />
    </Field>
  );
}

export function AmountField({ problem, ...rest }: TypedProps) {
  const { t } = useTranslation();
  const unreadable = rest.value.trim() !== '' && typedAmount(rest.value) === null;
  return (
    <TextField
      {...rest}
      problem={unreadable ? t('money.amount_unreadable') : problem}
      keyboard="decimal-pad"
    />
  );
}

/** Why the last try did not go through. */
export function Problem({ saver }: { saver: Saver }) {
  const s = useScaledStyles(base);
  return saver.problem ? (
    <Text style={s.problem} testID="payment-problem">
      {saver.problem}
    </Text>
  ) : null;
}

/**
 * The button that saves, and above it why the last try did not. When no
 * answer came back it sends the very same request again.
 */
export function SaveButton({
  saver,
  label,
  ready,
  onSave,
}: {
  saver: Saver;
  label: string;
  /** The fields hold something that can be saved. */
  ready: boolean;
  onSave: () => void;
}) {
  const { t } = useTranslation();
  const { phase } = saver;
  const unsure = phase === 'unsure';
  return (
    <>
      <Problem saver={saver} />
      <PrimaryButton
        label={
          phase === 'sending'
            ? t('money.saving')
            : unsure
              ? t('money.send_again')
              : label
        }
        onPress={unsure ? saver.again : onSave}
        disabled={!unsure && (phase !== 'idle' || !ready)}
        testID="payment-save"
      />
    </>
  );
}

const base = StyleSheet.create({
  field: { gap: 6 },
  label: { fontSize: 14, fontWeight: '600', color: tokens.ink2 },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: tokens.line,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: tokens.surface,
    color: tokens.ink,
    fontSize: 16,
  },
  inputProblem: { borderColor: tokens.bad },
  dim: { opacity: 0.6 },
  note: { fontSize: 12.5, color: tokens.ink3 },
  problem: { fontSize: 13, color: tokens.bad },
});
