export const ACCOUNT_A = '0b6f1c1e-6f0e-4c39-9a52-3f1f6f1f0a01';
export const ACCOUNT_B = '0b6f1c1e-6f0e-4c39-9a52-3f1f6f1f0a02';

/** Tokens as the server issues them. `label` tells one pair from another. */
export function tokensFor(accountId: string, label: string) {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return {
    accessToken: `${encode({ alg: 'HS256' })}.${encode({ sub: accountId, jti: label })}.signature`,
    refreshToken: `refresh-${label}`,
  };
}

export function reply(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status });
}

export const problem = (status: number, detail: string, more = {}) =>
  reply(status, { type: 'about:blank', status, detail, ...more });

export const signInAgain = () => problem(401, 'Sign in to resume sync');
export const updateApp = () => problem(426, 'Please update Cents to keep syncing');

/** Replaces fetch. Each request gets the next answer; an Error means the connection failed. */
export function mockFetch(...answers: (Response | Error | Promise<Response>)[]) {
  const mock = jest.fn(async (url: string, init: RequestInit): Promise<Response> => {
    const answer = answers.shift();
    if (answer === undefined) {
      throw new Error(`Unexpected request: ${init.method} ${url}`);
    }
    if (answer instanceof Error) {
      throw answer;
    }
    return answer;
  });
  global.fetch = mock as unknown as typeof fetch;

  return {
    /** The requests so far, reduced to what the tests compare. */
    requests: () =>
      mock.mock.calls.map(([url, init]) => ({
        path: new URL(url).pathname,
        token: new Headers(init.headers).get('Authorization')?.replace('Bearer ', ''),
        body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
      })),
    headers: (index: number) => new Headers(mock.mock.calls[index][1].headers),
  };
}
