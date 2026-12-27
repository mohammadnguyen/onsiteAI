import { useQuery } from '@tanstack/react-query';

import { listRevisions, type SiteLogEventOut } from '../api/siteLog';

/**
 * Every version of an entry, and with them who made the one that is shown and
 * why - the entry itself says only which it is and when it was made. Not asked
 * for while there is one version only: that one is what the entry says.
 *
 * A version never changes, so what was read stays good. A newer one gets a new
 * key, and with it a new read.
 */
export function useEntryVersions(event: SiteLogEventOut) {
  const shownNo = event.revision.revision_no;
  const versions = useQuery({
    queryKey: ['site-log', 'versions', event.site_log_event_id, shownNo],
    queryFn: () => listRevisions(event.site_log_event_id),
    enabled: shownNo > 1,
    staleTime: Infinity,
  });
  return {
    versions,
    /** The version that is shown. Undefined until the list is here. */
    shown: versions.data?.find((v) => v.revision_no === shownNo),
  };
}
