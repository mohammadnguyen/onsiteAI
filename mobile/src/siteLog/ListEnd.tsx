import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { NotRefreshed } from './NotRefreshed';

/**
 * The end of a list that loads in parts by itself (useNextPart.ts): the next
 * one is on its way, or something failed and it waits to be asked for.
 */
export function ListEnd({
  q,
  loadMore,
  failedTestID,
}: {
  q: { hasNextPage: boolean; isError: boolean; isFetching: boolean; isFetchingNextPage: boolean };
  loadMore: () => void;
  failedTestID: string;
}) {
  if (q.isFetchingNextPage) return <ActivityIndicator style={s.spinner} />;
  if (!q.isError || !q.hasNextPage) return null;
  return (
    <View style={s.failed}>
      <NotRefreshed
        q={{ isFetching: q.isFetching, refetch: loadMore }}
        message="siteLog.job.more_failed"
        action="siteLog.job.load_more"
        testID={failedTestID}
      />
    </View>
  );
}

const s = StyleSheet.create({
  spinner: { marginVertical: 16 },
  failed: { paddingHorizontal: 16, paddingBottom: 10 },
});
