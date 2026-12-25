import appConfig from '../../app.json';
import { ApiError, NetworkError, send } from './http';
import { mockFetch, problem, reply } from './testFixtures';

const failure = (request: Promise<unknown>) =>
  request.then(
    () => undefined,
    (error) => error,
  );

test('sends JSON with the app version and returns the JSON answer', async () => {
  const server = mockFetch(reply(200, { cursor: 7 }));
  const answer = await send('POST', '/v1/sync/push', { body: { a: 1 }, accessToken: 'access' });

  expect(answer).toEqual({ cursor: 7 });
  expect(server.requests()).toEqual([{ path: '/v1/sync/push', token: 'access', body: { a: 1 } }]);
  expect(server.headers(0).get('X-Cents-Client-Version')).toBe(appConfig.expo.version);
  expect(server.headers(0).get('Content-Type')).toBe('application/json');
});

test('sends the app version without a token or body too', async () => {
  const server = mockFetch(reply(200, {}));
  await send('GET', '/v1/sync/pull');
  expect(server.headers(0).get('X-Cents-Client-Version')).toBe(appConfig.expo.version);
  expect(server.requests()).toEqual([{ path: '/v1/sync/pull', token: undefined, body: undefined }]);
});

test('an empty answer is undefined', async () => {
  mockFetch(reply(204));
  expect(await send('POST', '/v1/auth/logout')).toBeUndefined();
});

test('an error answer becomes an ApiError with the server’s message and field errors', async () => {
  const errors = [{ field: 'password', message: 'Use at least 10 characters' }];
  mockFetch(problem(400, 'Some fields are invalid', { errors }));
  const error = await failure(send('POST', '/v1/auth/signup'));
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status: 400, detail: 'Some fields are invalid', errors });
});

test('an error page that is not JSON is still an ApiError', async () => {
  mockFetch(new Response('<html>Bad gateway</html>', { status: 502 }));
  const error = await failure(send('GET', '/v1/sync/pull'));
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status: 502, detail: undefined, errors: [] });
});

test('a lost connection is a NetworkError', async () => {
  mockFetch(new TypeError('Network request failed'));
  expect(await failure(send('GET', '/v1/sync/pull'))).toBeInstanceOf(NetworkError);
});

test('a success that is not JSON did not come from our server', async () => {
  mockFetch(new Response('<html>Hotel Wi-Fi</html>', { status: 200 }));
  expect(await failure(send('GET', '/v1/sync/pull'))).toBeInstanceOf(NetworkError);
});

describe('a request gives up after 30 seconds', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const untilAborted = (signal?: AbortSignal | null) =>
    new Promise<never>((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new Error('Aborted')));
    });

  test.each([
    ['nothing arrives', (signal?: AbortSignal | null) => untilAborted(signal)],
    [
      'the answer stalls partway',
      async (signal?: AbortSignal | null) => ({ ok: true, text: () => untilAborted(signal) }),
    ],
  ])('if %s, and not before', async (_, answer) => {
    global.fetch = ((_url: string, { signal }: RequestInit) =>
      answer(signal)) as unknown as typeof fetch;
    const settled = jest.fn();
    const error = failure(send('GET', '/v1/sync/pull'));
    error.then(settled);

    await jest.advanceTimersByTimeAsync(29_999);
    expect(settled).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalled();
    expect(await error).toBeInstanceOf(NetworkError);
  });
});

describe('the API address', () => {
  const development = __DEV__;
  const setDev = (value: boolean) => Object.assign(globalThis, { __DEV__: value });

  afterEach(() => {
    delete process.env.EXPO_PUBLIC_API_URL;
    setDev(development);
  });

  async function addressUsed(): Promise<string> {
    mockFetch(reply(200, {}));
    await send('GET', '/v1/sync/pull');
    return jest.mocked(global.fetch).mock.calls[0][0] as string;
  }

  test('is EXPO_PUBLIC_API_URL when set', async () => {
    process.env.EXPO_PUBLIC_API_URL = 'https://api.example.com';
    expect(await addressUsed()).toBe('https://api.example.com/v1/sync/pull');
  });

  test('is this computer in a development build', async () => {
    expect(await addressUsed()).toBe('http://10.0.2.2:8080/v1/sync/pull');
  });

  test('has no default in a release build', async () => {
    setDev(false);
    const server = mockFetch();
    expect(await failure(send('GET', '/v1/sync/pull'))).toMatchObject({
      message: 'EXPO_PUBLIC_API_URL is not set',
    });
    expect(server.requests()).toEqual([]);
  });
});
