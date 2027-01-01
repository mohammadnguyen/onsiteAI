/**
 * What the tests about a job's entries share: people, jobs and entries, and a
 * screen rendered over the real query cache, read back as the user reads it.
 */
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import React from 'react';
import { notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { AuthoredEntry, MediaType, SiteLogEventOut } from '../../../api/siteLog';
import { useAuthStore } from '../../../store/auth';
import { server } from './fakeServer';

export const ADMIN = { user_id: 'user-admin', full_name: 'Alex Admin', role: 'admin' };
export const WORKER = { user_id: 'user-worker', full_name: 'Wendy Worker', role: 'contributor' };
export const OTHER = { user_id: 'user-other', full_name: 'Oscar Other', role: 'contributor' };
type Person = typeof ADMIN;

export function signIn(person: Person): void {
  useAuthStore.setState({ userId: person.user_id, accessToken: 'token', sessionNonce: 1 });
  server.on('GET /auth/me', () => person);
}

export function job(id: string, name: string, status: 'active' | 'completed' = 'active') {
  return { job_id: id, job_name: name, job_code: null, site_address: null, status, summary: null, aliases: [] };
}

/** A moment in this phone's own time, this year unless said otherwise. */
export function at(day: number, month: number, time = '15:40', year = new Date().getFullYear()): string {
  const [hour, minute] = time.split(':').map(Number);
  return new Date(year, month - 1, day, hour, minute).toISOString();
}

export function entry(
  id: string,
  o: {
    text?: string | null;
    files?: MediaType[];
    /** Files that were announced and did not arrive. */
    lost?: MediaType[];
    place?: string;
    at?: string;
    by?: Person;
    job?: string | null;
    withdrawn?: boolean;
    /** Above 1, the entry was corrected or withdrawn since it was captured. */
    version?: number;
  } = {},
): AuthoredEntry {
  const by = o.by ?? WORKER;
  const jobId = o.job === undefined ? 'job-1' : o.job;
  const created = o.at ?? at(22, 12);
  const file = (type: MediaType, i: number, state: 'stored' | 'failed') => ({
    attachment_client_id: `${id}-${state}-${i}`,
    declared_media_type: type,
    declared_size_bytes: 1,
    state,
    evidence_id: state === 'stored' ? `${id}-evidence-${i}` : null,
    is_inline_text: false,
  });
  return {
    site_log_event_id: id,
    capture_client_id: `capture-${id}`,
    author_user_id: by.user_id,
    author: { user_id: by.user_id, full_name: by.full_name },
    job_id: jobId,
    job_state: jobId === null ? 'unassigned' : 'confirmed',
    capture_status: o.lost ? 'partial_failed' : 'complete',
    created_at: created,
    revision: {
      revision_no: o.version ?? 1,
      body_text: o.text === undefined ? `Entry ${id}` : o.text,
      internal_location: o.place ?? null,
      occurred_at: null,
      withdrawn: o.withdrawn ?? false,
      created_at: created,
    },
    attachments: [
      ...(o.files ?? []).map((type, i) => file(type, i, 'stored')),
      ...(o.lost ?? []).map((type, i) => file(type, i, 'failed')),
    ],
  };
}

/** The same entry from an answer that does not say who wrote it. */
export function unnamed(e: AuthoredEntry): SiteLogEventOut {
  const { author: _author, ...rest } = e;
  return rest;
}

// ---- rendering -------------------------------------------------------------

let client: QueryClient;
const mounted: ReactTestRenderer[] = [];

// The cache tells the screens on a timer, and Windows rounds the shortest one
// up to 16 ms: hundreds of them made these tests take minutes. This way
// nothing here waits for a clock.
notifyManager.setScheduler(queueMicrotask);

/**
 * As the app sets it up: no automatic retries. Nothing is forgotten on a
 * timer either - one left over would keep the test run open for minutes.
 */
export function freshCache(): QueryClient {
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { gcTime: Infinity },
    },
  });
  return client;
}

export function unmountAll(): void {
  while (mounted.length > 0) {
    const tree = mounted.pop();
    act(() => tree?.unmount());
  }
  client.clear();
}

export async function flush(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => {
      await new Promise((r) => setImmediate(r));
    });
  }
}

/** The phone reads by itself, as it does when the app comes to the front. */
export async function readAgain(): Promise<void> {
  await act(async () => client.invalidateQueries());
  await flush();
}

export async function render(screen: React.ReactElement): Promise<ReactTestRenderer> {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(<QueryClientProvider client={client}>{screen}</QueryClientProvider>);
  });
  mounted.push(tree);
  await flush();
  return tree;
}

/**
 * The elements with this testID, in screen order, once each. An id that ends
 * in `:` or `-` means all that start with it.
 */
export function shown(tree: ReactTestRenderer, id: string): ReactTestInstance[] {
  const matches = /[:-]$/.test(id) ? (x: string) => x.startsWith(id) : (x: string) => x === id;
  return tree.root.findAll(
    ({ props, parent }) =>
      typeof props.testID === 'string' &&
      matches(props.testID) &&
      parent?.props.testID !== props.testID,
  );
}

export const idsOf = (nodes: ReactTestInstance[]): string[] =>
  nodes.map((n) => String(n.props.testID).split(':')[1] ?? '');

const strings = (n: ReactTestInstance): string =>
  n.children.map((c) => (typeof c === 'string' ? c : strings(c))).join('');

/** The texts inside, one per line of text on the screen. */
export function linesOf(n: ReactTestInstance): string[] {
  if (n.type === ('Text' as unknown)) return [strings(n)];
  return n.children.flatMap((c) => (typeof c === 'string' ? [] : linesOf(c)));
}

export const linesIn = (tree: ReactTestRenderer, id: string): string[] =>
  shown(tree, id).flatMap(linesOf);

/** Press it the way a finger can: only what is there and enabled. */
export async function press(tree: ReactTestRenderer, id: string): Promise<void> {
  const [node] = tree.root.findAll(
    ({ props }) => props.testID === id && typeof props.onPress === 'function',
  );
  if (!node) throw new Error(`nothing to press: ${id}`);
  if (node.props.disabled) throw new Error(`disabled: ${id}`);
  await act(async () => {
    node.props.onPress();
  });
  await flush();
}
