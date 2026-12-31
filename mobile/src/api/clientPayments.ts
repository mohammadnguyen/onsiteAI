/**
 * Client payments (DEC-CLIENT-PAY-001): the API surface, typed locally.
 *
 * Mirrors backend/app/schemas/client_payment.py. Like src/api/tasks.ts, not
 * generated from the OpenAPI types.
 *
 * Amounts are strings ("27500.50"); the server adds them up. Days are
 * YYYY-MM-DD. Every change names the version the person had in front of them:
 * if the payment was changed since, the server writes nothing and answers 409.
 * All of it is for the builder only; the server enforces that.
 */
import { api } from './client';

export type ClientPaymentUser = { user_id: string; full_name: string };

export type ClientPaymentJob = {
  job_id: string;
  job_name: string;
  job_code: string | null;
  status: 'active' | 'completed';
};

export type ClientPaymentReceipt = {
  receipt_id: string;
  amount: string;
  received_on: string;
  recorded_by: ClientPaymentUser | null;
  created_at: string;
  /** Set: recorded by mistake and taken back; it no longer counts. */
  taken_back_at: string | null;
  taken_back_by: ClientPaymentUser | null;
};

export type ClientPayment = {
  client_payment_id: string;
  version: number;
  job: ClientPaymentJob;
  /** What the contract calls it. */
  name: string;
  /** What the client pays, with GST where the Job has GST. */
  amount: string;
  expected_on: string | null;
  /** Both set, or neither. */
  asked_on: string | null;
  due_on: string | null;
  received: string;
  outstanding: string;
  last_received_on: string | null;
  /** All of them, the ones taken back included. */
  receipts: ClientPaymentReceipt[];
  created_by: ClientPaymentUser | null;
  created_at: string;
  updated_at: string;
};

export type JobClientPayments = {
  /** In the order they were typed in. */
  payments: ClientPayment[];
  planned: string;
  received: string;
  /** Still open on payments that were asked for, and on those that were not. */
  waiting: string;
  not_asked: string;
};

export type OpenClientPayments = {
  /** Not yet received in full, over all Jobs, by the day to watch. */
  payments: ClientPayment[];
  /** Active, with a contract price, and no payment on their list. */
  jobs_without_payments: ClientPaymentJob[];
};

/** Like the server: longer names are refused. */
export const PAYMENT_NAME_MAX = 120;

export async function listJobPayments(jobId: string): Promise<JobClientPayments> {
  const r = await api.get<JobClientPayments>(`/jobs/${jobId}/client-payments`);
  return r.data;
}

export async function listOpenPayments(): Promise<OpenClientPayments> {
  const r = await api.get<OpenClientPayments>('/client-payments');
  return r.data;
}

export async function getPayment(id: string): Promise<ClientPayment> {
  const r = await api.get<ClientPayment>(`/client-payments/${id}`);
  return r.data;
}

/** Sent again with the same `create_client_id`, it adds nothing. */
export async function createPayment(
  jobId: string,
  body: { create_client_id: string; name: string; amount: string; expected_on: string | null },
): Promise<ClientPayment> {
  const r = await api.post<ClientPayment>(`/jobs/${jobId}/client-payments`, body);
  return r.data;
}

/** Only the fields sent are changed; `expected_on` may be cleared with null. */
export async function editPayment(
  id: string,
  body: {
    expected_version: number;
    name?: string;
    amount?: string;
    expected_on?: string | null;
  },
): Promise<ClientPayment> {
  const r = await api.patch<ClientPayment>(`/client-payments/${id}`, body);
  return r.data;
}

/** `amount` is the whole payment as asked for; from then on it is its amount. */
export async function askForPayment(
  id: string,
  body: { expected_version: number; amount: string; asked_on: string; due_on: string },
): Promise<ClientPayment> {
  const r = await api.post<ClientPayment>(`/client-payments/${id}/ask`, body);
  return r.data;
}

export async function takeBackAsk(id: string, expectedVersion: number): Promise<ClientPayment> {
  const r = await api.post<ClientPayment>(`/client-payments/${id}/ask/take-back`, {
    expected_version: expectedVersion,
  });
  return r.data;
}

/** Sent again with the same `create_client_id`, it records nothing twice. */
export async function recordReceipt(
  id: string,
  body: {
    expected_version: number;
    create_client_id: string;
    amount: string;
    received_on: string;
    /** They were asked about money of this amount on the Job, and said that
     * this is other money. Without it the server refuses. */
    other_money?: boolean;
  },
): Promise<ClientPayment> {
  const r = await api.post<ClientPayment>(`/client-payments/${id}/receipts`, body);
  return r.data;
}

export async function takeBackReceipt(
  id: string,
  receiptId: string,
  expectedVersion: number,
): Promise<ClientPayment> {
  const r = await api.post<ClientPayment>(
    `/client-payments/${id}/receipts/${receiptId}/take-back`,
    { expected_version: expectedVersion },
  );
  return r.data;
}

export async function removePayment(id: string, expectedVersion: number): Promise<void> {
  await api.post(`/client-payments/${id}/remove`, { expected_version: expectedVersion });
}
