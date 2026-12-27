import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { RevisionOut, SiteLogEventOut } from '../api/siteLog';
import { tokens } from '../ui/tokens';
import { VersionCard } from './EntryVersions';
import { personName } from './entryLine';
import { ReasonPicker } from './ReasonPicker';
import type { NotDone } from './reviseEntry';
import { askToLeave, type LeaveQuestion, useLeaveGuard } from './useLeaveGuard';
import { useRevise } from './useRevise';

const UNSAVED: LeaveQuestion = {
  title: 'siteLog.correct.leave_title',
  body: 'siteLog.correct.leave_body',
  confirm: 'siteLog.correct.leave_confirm',
  cancel: 'siteLog.correct.leave_cancel',
};

/** The entry was withdrawn meanwhile, and there is no more editing. */
const WITHDRAWN: LeaveQuestion = { ...UNSAVED, cancel: 'common.cancel' };

const STILL_SAVING: LeaveQuestion = {
  title: 'siteLog.correct.saving_leave_title',
  body: 'siteLog.correct.saving_leave_body',
  confirm: 'siteLog.correct.saving_leave_confirm',
  cancel: 'siteLog.correct.saving_leave_cancel',
};

/** After a save without an answer, whatever has been typed since. */
const MAYBE_SAVED: LeaveQuestion = {
  title: 'siteLog.correct.unsure_leave_title',
  body: 'siteLog.correct.unsure_leave_body',
  confirm: 'common.close',
  cancel: 'siteLog.correct.leave_cancel',
};

const REASONS = ['siteLog.correct.typo', 'siteLog.correct.wrong'] as const;

/**
 * The text of a saved entry, corrected in its place (PRODUCT.md, "Correcting
 * and withdrawing"). It asks why, and saves only a text that is another one.
 *
 * What is typed exists nowhere else. So this stays until it is saved or put
 * away, whatever a read in the background brings, and leaving it asks: by
 * Cancel as by leaving the page.
 */
export function CorrectionForm({
  event,
  onClose,
}: {
  event: SiteLogEventOut;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { myId, saving, revise } = useRevise(event);
  // The version that is being corrected: the one on the screen when this
  // opened, or the newest one once the server has said that there is one.
  const [base, setBase] = useState<RevisionOut>(event.revision);
  const [text, setText] = useState(base.body_text ?? '');
  const [reason, setReason] = useState('');
  const [notSaved, setNotSaved] = useState<NotDone | null>(null);

  // A withdrawn entry takes no correction. What was typed can still be read.
  const { withdrawn } = event.revision;
  // A save without an answer may have worked. Then even the text this began
  // with can be a change to what the entry says now.
  const unsure = notSaved?.kind === 'unconfirmed';
  const edited = unsure || text !== (base.body_text ?? '');
  const canSave = edited && text.trim() !== '' && reason !== '' && !saving;
  const question = saving ? STILL_SAVING : withdrawn ? WITHDRAWN : unsure ? MAYBE_SAVED : UNSAVED;
  useLeaveGuard(edited || saving, question);

  // Nothing is left to do here once the page has read that such a save had
  // worked - "try again" would be wrong then - or that the entry was withdrawn
  // before anything was typed.
  const done =
    (unsure &&
      event.revision.revision_no > base.revision_no &&
      event.revision.body_text === text) ||
    (withdrawn && !edited);
  useEffect(() => {
    if (done) onClose();
  }, [done, onClose]);

  const save = async () => {
    setNotSaved(null);
    const outcome = await revise({ body_text: text }, base.revision_no, reason);
    if (outcome.kind === 'stale') return;
    if (outcome.kind === 'saved') {
      onClose();
      return;
    }
    // The next Save is a change to the version that is shown now.
    if ('newest' in outcome) setBase(outcome.newest);
    setNotSaved(outcome);
  };

  const newer = notSaved !== null && 'newest' in notSaved && !withdrawn ? notSaved.newest : null;
  let message: string | null = null;
  if (withdrawn) message = t('siteLog.correct.withdrawn');
  else if (notSaved !== null) {
    message = t(`siteLog.correct.${notSaved.kind}`, {
      name: newer === null ? '' : personName(newer.actor, myId, t),
      detail: notSaved.kind === 'refused' ? notSaved.detail : '',
    });
  }

  return (
    <View style={s.wrap} testID="entry-correction">
      {newer !== null ? <VersionCard version={newer} myId={myId} /> : null}
      <TextInput
        value={text}
        onChangeText={setText}
        editable={!saving && !withdrawn}
        autoFocus
        multiline
        style={s.input}
        accessibilityLabel={t('siteLog.new.text_placeholder')}
        testID="entry-correction-text"
      />
      {withdrawn ? null : (
        <>
          <ReasonPicker
            question="siteLog.correct.why"
            choices={REASONS}
            disabled={saving}
            onChange={setReason}
          />
          <Text style={s.hint}>{t('siteLog.correct.hint')}</Text>
        </>
      )}
      {message !== null ? (
        <Text style={s.message} testID="entry-correction-message">
          {message}
        </Text>
      ) : null}
      <View style={s.buttons}>
        {withdrawn ? null : (
          <Pressable
            onPress={() => void save()}
            disabled={!canSave}
            accessibilityRole="button"
            hitSlop={12}
            testID="entry-correction-save"
          >
            <Text style={[s.link, canSave ? null : s.dim]}>{t('common.save')}</Text>
          </Pressable>
        )}
        <Pressable
          onPress={() => (edited ? askToLeave(t, question, onClose) : onClose())}
          disabled={saving}
          accessibilityRole="button"
          hitSlop={12}
          testID="entry-correction-cancel"
        >
          <Text style={[s.cancel, saving ? s.dim : null]}>
            {t(withdrawn ? 'common.close' : 'common.cancel')}
          </Text>
        </Pressable>
        {saving ? <ActivityIndicator size="small" testID="entry-correction-saving" /> : null}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: 10 },
  input: {
    minHeight: 96,
    borderWidth: 1,
    borderColor: tokens.selBorder,
    borderRadius: 12,
    padding: 12,
    color: tokens.ink,
    backgroundColor: tokens.surface,
    fontSize: 16,
    textAlignVertical: 'top',
  },
  hint: { color: tokens.ink3, fontSize: 13 },
  message: { color: tokens.warnMid, fontSize: 13 },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: 24 },
  link: { color: tokens.primary, fontWeight: '600', fontSize: 15 },
  cancel: { color: tokens.ink3, fontWeight: '600', fontSize: 15 },
  dim: { opacity: 0.4 },
});
