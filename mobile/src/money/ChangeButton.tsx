import { StyleSheet, Text } from 'react-native';
import { useTranslation } from 'react-i18next';

import { confirmDestructive } from '../siteLog/dialogs';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { ActionButton } from './ActionButton';
import type { Saving } from './useSave';

/**
 * One change that needs no form. Above it stands why the last try did not go
 * through; when no answer came back it sends the very same request again.
 */
export function ChangeButton<T>({
  saver,
  label,
  ask,
  send,
  done,
  disabled,
  buttonTestID,
}: {
  saver: Saving<T>;
  label: string;
  /** It undoes something, so it asks first: the question, and what a yes means. */
  ask?: { title: string; body: string };
  send: () => Promise<T>;
  done: () => void;
  disabled?: boolean;
  buttonTestID: string;
}) {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  const { phase, problem } = saver;
  const unsure = phase === 'unsure';
  const start = () => saver.save(send, done);
  const press = () => {
    if (ask === undefined) return start();
    confirmDestructive({
      ...ask,
      confirmLabel: label,
      cancelLabel: t('common.cancel'),
      onConfirm: start,
    });
  };
  return (
    <>
      {problem ? (
        <Text style={s.problem} testID={`${buttonTestID}-problem`}>
          {problem}
        </Text>
      ) : null}
      <ActionButton
        kind={ask && 'danger'}
        wide
        label={
          phase === 'sending' ? t('money.saving') : unsure ? t('money.send_again') : label
        }
        onPress={unsure ? saver.again : press}
        disabled={!unsure && (phase !== 'idle' || disabled)}
        testID={buttonTestID}
      />
    </>
  );
}

const base = StyleSheet.create({
  problem: { fontSize: 13, color: tokens.bad },
});
