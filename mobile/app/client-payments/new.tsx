import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useJob } from '../../src/api/hooks/useJobs';
import { AddForm } from '../../src/clientPayments/AddForm';
import { CLIENT_PAYMENTS } from '../../src/clientPayments/area';
import { contractPrice } from '../../src/clientPayments/contractPrice';
import { JobName } from '../../src/clientPayments/JobName';
import { useJobPayments } from '../../src/clientPayments/queries';
import { money } from '../../src/money/amounts';
import { Note, Page } from '../../src/money/Page';
import { readProblem, shownOf, wasRefused } from '../../src/money/refusals';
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
          message="money.not_refreshed"
          testID="payments-older"
        />
      ) : null}
      {wasRefused(list.error) ? (
        <Note warn testID="payments-problem">
          {readProblem(CLIENT_PAYMENTS, list.error, t)}
        </Note>
      ) : jobId ? (
        <AddForm jobId={jobId} note={soFar} />
      ) : null}
    </Page>
  );
}
