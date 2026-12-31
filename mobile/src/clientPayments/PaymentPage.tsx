import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import type { ClientPayment } from '../api/clientPayments';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { useToday } from '../util/useToday';
import { money } from './amounts';
import { Page, Read } from './Page';
import { usePayment } from './queries';
import { standing } from './wording';

/** The page of one change to a payment: which one, how it stands, the form. */
export function PaymentPage({
  title,
  children,
}: {
  title: string;
  children: (p: ClientPayment) => ReactNode;
}) {
  const s = useScaledStyles(base);
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const today = useToday();
  const q = usePayment(id ?? null);
  return (
    <Page title={title} fallback={`/client-payments/${id}`}>
      <Read q={q}>
        {(p) => (
          <>
            <View>
              <Text style={s.name}>{`${p.name} · ${money(p.amount)}`}</Text>
              <Text style={s.job}>{p.job.job_name}</Text>
              {standing(p, today, t).map((line) => (
                <Text key={line} style={s.job}>
                  {line}
                </Text>
              ))}
            </View>
            {children(p)}
          </>
        )}
      </Read>
    </Page>
  );
}

const base = StyleSheet.create({
  name: { fontSize: 16.5, fontWeight: '700', color: tokens.ink },
  job: { fontSize: 14, color: tokens.ink2, marginTop: 2 },
});
