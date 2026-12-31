import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useJob } from '../../../src/api/hooks/useJobs';
import { CLIENT_PAYMENTS } from '../../../src/clientPayments/area';
import { JobName } from '../../../src/clientPayments/JobName';
import { JobPlan } from '../../../src/clientPayments/JobPlan';
import { useJobPayments } from '../../../src/clientPayments/queries';
import { Page, Read } from '../../../src/money/Page';
import { NotRefreshed } from '../../../src/siteLog/NotRefreshed';

/** The payments a Job's client is to make (DEC-CLIENT-PAY-001). */
export default function JobPaymentsScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const job = useJob(id ?? null);
  const q = useJobPayments(id ?? null);
  return (
    <Page
      title={t('clientPayments.plan.title')}
      fallback={`/jobs/${id}`}
      onRefresh={() => Promise.all([job.refetch(), q.refetch()])}
    >
      <JobName>{job.data?.job_name}</JobName>
      {job.isError && !q.isError ? (
        <NotRefreshed q={job} message="clientPayments.job_unread" testID="payments-job-unread" />
      ) : null}
      <Read area={CLIENT_PAYMENTS} q={q}>{(plan) => <JobPlan jobId={id} job={job.data} plan={plan} />}</Read>
    </Page>
  );
}
