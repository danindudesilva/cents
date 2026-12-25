import appConfig from '../../app.json';

const TIMEOUT_MS = 30_000;

export type FieldError = { field: string; message: string };

/** The server answered with an error. `detail` is its message for the user. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly detail: string | undefined,
    readonly errors: FieldError[],
  ) {
    super(`The server answered ${status}`);
    this.name = 'ApiError';
  }
}

/** No usable answer. The server may still have handled the request. */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super('Could not reach the server', { cause });
    this.name = 'NetworkError';
  }
}

export type Method = 'GET' | 'POST' | 'DELETE';

/**
 * Sends one request, without session handling: use `session.request` for calls that need a signed-in
 * user. Throws ApiError or NetworkError, or a plain Error if the build has no API address.
 */
export async function send<T>(
  method: Method,
  path: string,
  { body, accessToken }: { body?: unknown; accessToken?: string } = {},
): Promise<T> {
  const url = baseUrl() + path;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    // Without it the server answers 426 (E17).
    'X-Cents-Client-Version': appConfig.expo.version,
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (accessToken !== undefined) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), TIMEOUT_MS);
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: timeout.signal,
    });
    text = await response.text();
  } catch (error) {
    throw new NetworkError(error);
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const { detail, errors } = parseProblem(text);
    throw new ApiError(response.status, detail, errors ?? []);
  }
  if (text === '') {
    return undefined as T;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    // Not our server, for example a Wi-Fi login page.
    throw new NetworkError(error);
  }
}

function parseProblem(text: string): { detail?: string; errors?: FieldError[] } {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    // A proxy's error page.
    return {};
  }
}

function baseUrl(): string {
  if (process.env.EXPO_PUBLIC_API_URL) {
    return process.env.EXPO_PUBLIC_API_URL;
  }
  if (__DEV__) {
    // This computer, as the Android emulator sees it.
    return 'http://10.0.2.2:8080';
  }
  throw new Error('EXPO_PUBLIC_API_URL is not set');
}
