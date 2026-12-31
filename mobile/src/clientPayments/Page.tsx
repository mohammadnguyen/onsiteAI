import { useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import type { UseQueryResult } from '@tanstack/react-query';

import { BackLink } from '../siteLog/BackLink';
import { NotRefreshed } from '../siteLog/NotRefreshed';
import { useScaledStyles } from '../ui/type';
import { tokens } from '../ui/tokens';
import { readProblem, shownOf, wasRefused } from './refusals';

/** The frame all pages about client payments share. */
export function Page({
  title,
  fallback,
  onRefresh,
  children,
}: {
  title: string;
  /** Where Back goes when there is nothing to go back to. */
  fallback: string;
  /** What pulling down reads again. */
  onRefresh?: () => Promise<unknown>;
  children: ReactNode;
}) {
  const s = useScaledStyles(base);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = () => {
    setRefreshing(true);
    void onRefresh?.().finally(() => setRefreshing(false));
  };
  return (
    <SafeAreaView style={s.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={s.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={s.body}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            onRefresh ? (
              <RefreshControl
                refreshing={refreshing}
                onRefresh={refresh}
                tintColor={tokens.ink3}
              />
            ) : undefined
          }
        >
          <BackLink fallback={fallback} />
          <Text style={s.h1}>{title}</Text>
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** What was read, or why there is nothing to show. When it cannot be read
 * again the older answer stays, and the page says that it is older. */
export function Read<T>({
  q,
  children,
}: {
  q: UseQueryResult<T>;
  children: (data: T) => ReactNode;
}) {
  const { t } = useTranslation();
  const data = shownOf(q);
  if (data !== undefined) {
    return (
      <>
        {q.isError ? (
          <NotRefreshed q={q} message="clientPayments.not_refreshed" testID="payments-older" />
        ) : null}
        {children(data)}
      </>
    );
  }
  if (!q.isError) return <ActivityIndicator color={tokens.ink3} />;
  // Asking again changes nothing about a no.
  return wasRefused(q.error) ? (
    <Note warn testID="payments-problem">
      {readProblem(q.error, t)}
    </Note>
  ) : (
    <NotRefreshed
      q={q}
      message="clientPayments.load_failed"
      action="common.retry"
      testID="payments-problem"
    />
  );
}

/** Below the title: which Job this is about. */
export function JobName({ children }: { children: string | undefined }) {
  const s = useScaledStyles(base);
  return children ? <Text style={s.job}>{children}</Text> : null;
}

export function Note({
  warn,
  testID,
  children,
}: {
  warn?: boolean;
  testID?: string;
  children: ReactNode;
}) {
  const s = useScaledStyles(base);
  return (
    <Text style={[s.note, warn ? s.warn : null]} testID={testID}>
      {children}
    </Text>
  );
}

const base = StyleSheet.create({
  safe: { flex: 1, backgroundColor: tokens.bg },
  flex: { flex: 1 },
  body: { padding: 16, paddingBottom: 32, gap: 12 },
  h1: { fontSize: 22, fontWeight: '700', color: tokens.ink },
  job: { marginTop: -6, fontSize: 15, color: tokens.ink2 },
  note: { fontSize: 13, color: tokens.ink3 },
  warn: { color: tokens.warnMid },
});
