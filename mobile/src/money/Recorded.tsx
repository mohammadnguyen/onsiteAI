import { StyleSheet, Text } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';

type Person = { full_name: string } | null;

/** Who recorded it and when, and who took it back. */
export function Recorded({
  r,
}: {
  r: {
    recorded_by: Person;
    created_at: string;
    taken_back_at: string | null;
    taken_back_by: Person;
  };
}) {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  const by = (who: Person, at: string) => ({
    name: who?.full_name ?? '—',
    when: new Date(at).toLocaleString(),
  });
  return (
    <>
      <Text style={s.by}>{t('money.recorded_by', by(r.recorded_by, r.created_at))}</Text>
      {r.taken_back_at !== null ? (
        <Text style={s.by}>{t('money.taken_back_by', by(r.taken_back_by, r.taken_back_at))}</Text>
      ) : null}
    </>
  );
}

const base = StyleSheet.create({
  by: { fontSize: 12.5, color: tokens.ink3 },
});
