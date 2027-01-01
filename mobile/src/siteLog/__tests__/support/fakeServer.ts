/**
 * The HTTP client, answered by the test.
 *
 * Stands in for src/api/client, so the real request functions and the real
 * query cache run above it. A route answers with a value or a promise, or
 * refuses by throwing; a route nobody set up answers 404, like a server that
 * does not have it.
 */
type Sent = Record<string, unknown>;
type Answer = (sent: Sent) => unknown;

const routes = new Map<string, Answer>();
const requests: { route: string; sent: Sent }[] = [];

export const server = {
  /** `route` as in `GET /jobs`. The answer gets the params or the body. */
  on(route: string, answer: Answer): void {
    routes.set(route, answer);
  },
  /** What was sent to this route, oldest first. */
  sentTo(route: string): Sent[] {
    return requests.filter((r) => r.route === route).map((r) => r.sent);
  },
  reset(): void {
    routes.clear();
    requests.length = 0;
  },
};

export function httpError(status: number, detail = `HTTP ${status}`): Error {
  return Object.assign(new Error(detail), {
    isAxiosError: true,
    response: { status, data: { detail } },
  });
}

export function noSignal(): Error {
  return Object.assign(new Error('Network Error'), { isAxiosError: true, code: 'ERR_NETWORK' });
}

/** An answer the test gives when it chooses. */
export function held<T>(): { answer: Promise<T>; give: (value: T) => void; fail: (e: Error) => void } {
  let give!: (value: T) => void;
  let fail!: (e: Error) => void;
  const answer = new Promise<T>((resolve, reject) => {
    give = resolve;
    fail = reject;
  });
  return { answer, give, fail };
}

async function ask(route: string, sent: Sent): Promise<{ data: unknown }> {
  requests.push({ route, sent });
  const answer = routes.get(route);
  if (!answer) throw httpError(404, `no ${route}`);
  return { data: await answer(sent) };
}

export const api = {
  get: (url: string, config: { params?: Sent } = {}) => ask(`GET ${url}`, config.params ?? {}),
  post: (url: string, body: Sent = {}) => ask(`POST ${url}`, body),
  patch: (url: string, body: Sent = {}) => ask(`PATCH ${url}`, body),
  put: (url: string, body: Sent = {}) => ask(`PUT ${url}`, body),
  delete: (url: string) => ask(`DELETE ${url}`, {}),
};
