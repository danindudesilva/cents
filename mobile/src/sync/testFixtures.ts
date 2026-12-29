import NetInfo, {
  type NetInfoChangeHandler,
  type NetInfoState,
} from '@react-native-community/netinfo';

import { ApiError, type Method } from '../api/http';
import { ACCOUNT_A, tokensFor } from '../api/testFixtures';
import type { createFakeServer } from './fakeServer';

/** The phone's connection. Offline at first. */
export function mockConnection() {
  const listeners = new Set<NetInfoChangeHandler>();
  let isConnected: boolean | null = false;
  let isInternetReachable: boolean | null = false;
  const tell = (listener: NetInfoChangeHandler) =>
    listener({ isConnected, isInternetReachable } as NetInfoState);
  jest.mocked(NetInfo.addEventListener).mockImplementation((listener) => {
    listeners.add(listener);
    tell(listener);
    return () => listeners.delete(listener);
  });
  return {
    listeners,
    /** `reachable`: whether the network leads to the internet. */
    set(connected: boolean | null, reachable = connected) {
      isConnected = connected;
      isInternetReachable = reachable;
      listeners.forEach(tell);
    },
  };
}

/** Replaces fetch with the fake server, for requests that go through a real session of account A. */
export function serveFetch(server: ReturnType<typeof createFakeServer>) {
  const auth = { refreshes: 0, refuseRefresh: false };
  const answer = (status: number, body: unknown) => ({
    ok: status < 400,
    status,
    // Not a real Response: reading its body doesn't finish under fake timers.
    text: async () => JSON.stringify(body),
  });
  global.fetch = (async (url: string, { method, body }: RequestInit) => {
    const { pathname, search } = new URL(url);
    if (pathname === '/v1/auth/refresh') {
      auth.refreshes++;
      return auth.refuseRefresh
        ? answer(401, {})
        : answer(200, tokensFor(ACCOUNT_A, `refresh-${auth.refreshes}`));
    }
    try {
      const sent = body === undefined ? undefined : JSON.parse(String(body));
      return answer(200, await server.request(method as Method, pathname + search, sent));
    } catch (error) {
      if (error instanceof ApiError) {
        return answer(error.status, {});
      }
      throw error;
    }
  }) as unknown as typeof fetch;
  return auth;
}
