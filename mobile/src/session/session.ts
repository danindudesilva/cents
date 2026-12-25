import { getItem, setItem } from 'expo-secure-store';

import { ApiError, send, type Method } from '../api/http';

const STORE_KEY = 'session';

export type Tokens = { accessToken: string; refreshToken: string };

export type SessionState = (
  | { status: 'signedOut' }
  /** Expired: this account's local data stays usable, but nothing syncs until it signs in again. */
  | { status: 'signedIn' | 'expired'; accountId: string }
) & {
  /** The server no longer serves this app version (E17). */
  updateRequired: boolean;
};

/** There is no live session to send the request with. Local data is not affected. */
export class SessionExpiredError extends Error {
  constructor() {
    super('Not signed in');
    this.name = 'SessionExpiredError';
  }
}

/** What secure storage holds. The refresh token is null once the session has expired. */
type Saved = { accountId: string; refreshToken: string | null };

export type Session = ReturnType<typeof createSession>;

/** Sessions as in ADR-003. The app uses the shared `session` below. */
export function createSession() {
  let saved = load();
  let accessToken: string | null = null;
  let refreshing: Promise<string> | null = null;
  /** Goes up on every sign in and sign out, so work started before one can tell. */
  let generation = 0;
  let state = stateOf(saved, false);
  const listeners = new Set<() => void>();

  function setState(next: SessionState): void {
    state = next;
    listeners.forEach((listener) => listener());
  }

  function replace(next: Saved | null, nextAccessToken: string | null): void {
    // First, so that if it fails nothing has changed.
    setItem(STORE_KEY, JSON.stringify(next));
    generation++;
    saved = next;
    accessToken = nextAccessToken;
    refreshing = null;
    setState(stateOf(saved, state.updateRequired));
  }

  function signIn(tokens: Tokens): void {
    const accountId = accountIdOf(tokens.accessToken);
    replace({ accountId, refreshToken: tokens.refreshToken }, tokens.accessToken);
  }

  /** Forgets the session on this phone only. The account's local data stays (AC-SET-04). */
  function signOut(): void {
    replace(null, null);
  }

  function expire(): void {
    if (!saved) {
      return;
    }
    saved = { ...saved, refreshToken: null };
    accessToken = null;
    try {
      setItem(STORE_KEY, JSON.stringify(saved));
    } catch {
      // The old token stays stored. After a restart the server refuses it again.
    }
    setState(stateOf(saved, state.updateRequired));
  }

  /**
   * Sends a request as the signed-in user, refreshing the session if needed. Throws
   * SessionExpiredError if there is no live session, or ApiError or NetworkError, which leave the
   * session as it was.
   */
  async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
    const started = generation;
    const token = accessToken ?? (await refresh());
    try {
      return await call<T>(method, path, { body, accessToken: token });
    } catch (error) {
      if (!isUnauthorized(error)) {
        throw error;
      }
    }

    if (generation !== started) {
      throw new SessionExpiredError();
    }
    // Another request may have refreshed while this one was on its way.
    const newToken = accessToken && accessToken !== token ? accessToken : await refresh();
    try {
      return await call<T>(method, path, { body, accessToken: newToken });
    } catch (error) {
      if (!isUnauthorized(error)) {
        throw error;
      }
      if (generation === started) {
        expire();
      }
      throw new SessionExpiredError();
    }
  }

  /** At most one refresh at a time: of two parallel ones, only the later token would stay live. */
  function refresh(): Promise<string> {
    if (!refreshing) {
      const attempt = rotate().finally(() => {
        if (refreshing === attempt) {
          refreshing = null;
        }
      });
      refreshing = attempt;
    }
    return refreshing;
  }

  async function rotate(): Promise<string> {
    if (!saved?.refreshToken) {
      throw new SessionExpiredError();
    }
    const started = generation;
    const { accountId, refreshToken } = saved;
    let tokens: Tokens;
    try {
      tokens = await call<Tokens>('POST', '/v1/auth/refresh', { body: { refreshToken } });
    } catch (error) {
      // Only a 401 ends the session. After any other failure the same token still works, even if the
      // server had already replaced it.
      if (!isUnauthorized(error)) {
        throw error;
      }
      if (generation === started) {
        expire();
      }
      throw new SessionExpiredError();
    }
    if (generation !== started) {
      throw new SessionExpiredError();
    }
    const next = { accountId, refreshToken: tokens.refreshToken };
    // Before using it. If this fails, the next refresh sends the old token, which still works.
    setItem(STORE_KEY, JSON.stringify(next));
    saved = next;
    accessToken = tokens.accessToken;
    return accessToken;
  }

  /** `send`, noting whether the server still accepts this app version. */
  async function call<T>(...args: Parameters<typeof send>): Promise<T> {
    try {
      const answer = await send<T>(...args);
      setUpdateRequired(false);
      return answer;
    } catch (error) {
      if (error instanceof ApiError) {
        setUpdateRequired(error.status === 426);
      }
      throw error;
    }
  }

  function setUpdateRequired(updateRequired: boolean): void {
    if (state.updateRequired !== updateRequired) {
      setState({ ...state, updateRequired });
    }
  }

  return {
    getState: () => state,
    /** Calls the listener after each state change, until the returned function is called. */
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    signIn,
    signOut,
    request,
  };
}

export const session = createSession();

function load(): Saved | null {
  try {
    return JSON.parse(getItem(STORE_KEY) ?? 'null');
  } catch {
    // The phone can't decrypt it. Signing in again reopens the same local data.
    return null;
  }
}

function stateOf(saved: Saved | null, updateRequired: boolean): SessionState {
  if (!saved) {
    return { status: 'signedOut', updateRequired };
  }
  const status = saved.refreshToken === null ? 'expired' : 'signedIn';
  return { status, accountId: saved.accountId, updateRequired };
}

function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

/** The access token is a JWT with the account ID in `sub` (ADR-003). */
function accountIdOf(accessToken: string): string {
  const payload = accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '='))).sub;
}
