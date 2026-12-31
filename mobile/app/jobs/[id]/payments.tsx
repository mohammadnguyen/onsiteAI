import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useJob } from '../../../src/api/hooks/useJobs';
import { JobPlan } from '../../../src/clientPayments/JobPlan';
import { JobName, Page, Read } from '../../../src/clientPayments/Page';
import { useJobPayments } from '../../../src/clientPayments/queries';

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
      <Read q={q}>{(plan) => <JobPlan jobId={id} job={job.data} plan={plan} />}</Read>
    </Page>
  );
}
