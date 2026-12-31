import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useJob } from '../../src/api/hooks/useJobs';
import { AddForm } from '../../src/clientPayments/AddForm';
import { contractPrice, money } from '../../src/clientPayments/amounts';
import { JobName, Note, Page } from '../../src/clientPayments/Page';
import { useJobPayments } from '../../src/clientPayments/queries';
import { readProblem, shownOf, wasRefused } from '../../src/clientPayments/refusals';
import { NotRefreshed } from '../../src/siteLog/NotRefreshed';

/** Add a payment to a Job's list, from the contract or for extra work. */
export default function NewClientPaymentScreen() {
  const { t } = useTranslation();
  const { jobId } = useLocalSearchParams<{ jobId: string }>();
  const job = useJob(jobId ?? null);
  const list = useJobPayments(jobId ?? null);
  const plan = shownOf(list);
  const price = contractPrice(job.data);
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
      <JobName>{job.data?.job_name}</JobName>
      {soFar !== null && (job.isError || list.isError) ? (
        <NotRefreshed
          q={job.isError ? job : list}
          message="clientPayments.not_refreshed"
          testID="payments-older"
        />
      ) : null}
      {wasRefused(list.error) ? (
        <Note warn testID="payments-problem">
          {readProblem(list.error, t)}
        </Note>
      ) : jobId ? (
        <AddForm jobId={jobId} note={soFar} />
      ) : null}
    </Page>
  );
}
