import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { SiteLogEventOut } from '../api/siteLog';
import { tokens } from '../ui/tokens';
import { entryDayTime, personName } from './entryLine';
import { ReasonPicker } from './ReasonPicker';
import type { NotDone } from './reviseEntry';
import { useEntryVersions } from './useEntryVersions';
import { useRevise } from './useRevise';

const REASONS = ['siteLog.withdraw.mistake', 'siteLog.withdraw.duplicate'] as const;

/**
 * Taking a whole entry back, at the end of its page (PRODUCT.md, "Correcting
 * and withdrawing"): for its author or an admin. The box says what happens and
 * asks why, and only its own button does it.
 */
export function WithdrawSection({
  event,
  onGrow,
}: {
  event: SiteLogEventOut;
  /** The box opened or got longer, below what the page was showing. */
  onGrow: () => void;
}) {
  const { t } = useTranslation();
  const { mayChange, saving, revise } = useRevise(event);
  // The version that was on the screen when the box opened; null while it is
  // closed. A newer one must be seen before the entry goes.
  const [basedOn, setBasedOn] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [notDone, setNotDone] = useState<NotDone | null>(null);

  if (!mayChange) return null;
  if (basedOn === null) {
    return (
      <Pressable
        style={s.start}
        onPress={() => setBasedOn(event.revision.revision_no)}
        accessibilityRole="button"
        hitSlop={12}
        testID="entry-withdraw"
      >
        <Text style={s.withdraw}>{t('siteLog.withdraw.start')}</Text>
      </Pressable>
    );
  }

  const canWithdraw = reason !== '' && !saving;
  const withdraw = async () => {
    setNotDone(null);
    const outcome = await revise({ withdrawn: true }, basedOn, reason);
    // Withdrawn: the page shows it as such now, and this section goes away.
    if (outcome.kind === 'stale' || outcome.kind === 'saved') return;
    if ('newest' in outcome) setBasedOn(outcome.newest.revision_no);
    setNotDone(outcome);
  };
  const close = () => {
    setBasedOn(null);
    setReason('');
    setNotDone(null);
  };

  return (
    <View style={s.box} onLayout={onGrow} testID="entry-withdraw-box">
      <Text style={s.title}>{t('siteLog.withdraw.start')}</Text>
      <Text style={s.what}>{t('siteLog.withdraw.what')}</Text>
      <ReasonPicker
        question="siteLog.withdraw.why"
        choices={REASONS}
        disabled={saving}
        onChange={setReason}
      />
      {notDone !== null ? (
        <Text style={s.message} testID="entry-withdraw-message">
          {t(`siteLog.withdraw.${notDone.kind}`, {
            detail: notDone.kind === 'refused' ? notDone.detail : '',
          })}
        </Text>
      ) : null}
      <View style={s.buttons}>
        <Pressable
          onPress={() => void withdraw()}
          disabled={!canWithdraw}
          accessibilityRole="button"
          hitSlop={12}
          testID="entry-withdraw-confirm"
        >
          <Text style={[s.withdraw, canWithdraw ? null : s.dim]}>
            {t('siteLog.withdraw.confirm')}
          </Text>
        </Pressable>
        <Pressable
          onPress={close}
          disabled={saving}
          accessibilityRole="button"
          hitSlop={12}
          testID="entry-withdraw-cancel"
        >
          <Text style={[s.cancel, saving ? s.dim : null]}>{t('common.cancel')}</Text>
        </Pressable>
        {saving ? <ActivityIndicator size="small" testID="entry-withdraw-saving" /> : null}
      </View>
    </View>
  );
}

/** On top of a withdrawn entry's page: that it is, by whom, when and why. */
export function WithdrawnBanner({ event }: { event: SiteLogEventOut }) {
  const { t } = useTranslation();
  const { myId } = useRevise(event);
  const { shown } = useEntryVersions(event);
  if (!event.revision.withdrawn) return null;

  // When, at least: by whom and why comes with the list of versions.
  const details = [
    shown ? personName(shown.actor, myId, t) : null,
    entryDayTime(event.revision.created_at),
    shown?.reason,
  ];
  return (
    <View style={s.banner} testID="entry-withdrawn">
      <Text style={s.withdraw}>{t('siteLog.withdraw.done')}</Text>
      <Text style={s.what}>{details.filter(Boolean).join(' · ')}</Text>
      <Text style={s.what}>{t('siteLog.withdraw.done_note')}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  start: { alignSelf: 'flex-start', marginTop: 24 },
  withdraw: { color: tokens.bad, fontWeight: '600', fontSize: 15 },
  box: {
    marginTop: 24,
    gap: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: tokens.badBorder,
    backgroundColor: tokens.surface,
  },
  title: { color: tokens.ink, fontWeight: '700', fontSize: 16 },
  what: { color: tokens.ink2, fontSize: 14 },
  message: { color: tokens.warnMid, fontSize: 13 },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: 24 },
  cancel: { color: tokens.ink3, fontWeight: '600', fontSize: 15 },
  dim: { opacity: 0.4 },
  banner: {
    gap: 4,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: tokens.badBorder,
    backgroundColor: tokens.badBg,
  },
});
