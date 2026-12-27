import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { NotRefreshed } from './NotRefreshed';
import type { NextPart } from './useNextPart';

/**
 * The end of a list that loads in parts by itself (useNextPart.ts): the next
 * one is on its way, or something failed and it waits to be asked for.
 *
 * On its way is also what still waits for the list to be read again. That has
 * to be seen, and a FlatList needs it: to someone who stays at the end it
 * reports that end again only when its length has changed, and the wait can
 * end without a request, by switching to a filter with rows of the same height.
 */
export function ListEnd({
  q,
  next,
  failedTestID,
}: {
  q: { hasNextPage: boolean; isError: boolean; isFetching: boolean; isFetchingNextPage: boolean };
  next: NextPart;
  failedTestID: string;
}) {
  if (q.isFetchingNextPage || next.waiting) return <ActivityIndicator style={s.spinner} />;
  if (!q.isError || !q.hasNextPage) return null;
  return (
    <View style={s.failed}>
      <NotRefreshed
        q={{ isFetching: q.isFetching, refetch: next.loadMore }}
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
