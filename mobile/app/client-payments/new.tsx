import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useJob } from '../../src/api/hooks/useJobs';
import { AddForm } from '../../src/clientPayments/AddForm';
import { contractPrice, money } from '../../src/clientPayments/amounts';
import { JobName, Page } from '../../src/clientPayments/Page';
import { useJobPayments } from '../../src/clientPayments/queries';

/** Add a payment to a Job's list, from the contract or for extra work. */
export default function NewClientPaymentScreen() {
  const { t } = useTranslation();
  const { jobId } = useLocalSearchParams<{ jobId: string }>();
  const job = useJob(jobId ?? null).data;
  const plan = useJobPayments(jobId ?? null).data;
  const price = contractPrice(job);
  // Both only when both are known: a sum that was not read is not zero.
  const soFar =
    price && plan
      ? t('clientPayments.form.so_far', {
          contract: money(price.amount),
          sum: money(plan.planned),
        })
      : null;
  return (
    <Page title={t('clientPayments.plan.new_title')} fallback={`/jobs/${jobId}/payments`}>
      <JobName>{job?.job_name}</JobName>
      {jobId ? <AddForm jobId={jobId} note={soFar} /> : null}
    </Page>
  );
}
