import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import type { ReactNode } from 'react';

import { session } from '../session/session';
import { syncBlockedMessage, useSession } from '../session/useSession';
import { useLogIn, useSignUp } from './auth';
import {
  ACCOUNT_A,
  mockFetch,
  problem,
  reply,
  signInAgain,
  tokensFor,
  updateApp,
} from './testFixtures';

const credentials = { email: 'a@example.com', password: 'correct horse' };

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
}

afterEach(() => act(() => session.signOut()));

test.each([
  ['useLogIn', useLogIn, '/v1/auth/login', 200],
  ['useSignUp', useSignUp, '/v1/auth/signup', 201],
])('%s signs in with the tokens it gets', async (_, useHook, path, status) => {
  const server = mockFetch(reply(status, tokensFor(ACCOUNT_A, 'first')));
  const { result } = await renderHook(() => ({ auth: useHook(), state: useSession() }), {
    wrapper,
  });
  expect(result.current.state.status).toBe('signedOut');

  await act(() => result.current.auth.mutateAsync(credentials));
  expect(server.requests()).toEqual([{ path, body: credentials }]);
  expect(result.current.state).toMatchObject({ status: 'signedIn', accountId: ACCOUNT_A });
});

test('a refused log in gives the server’s message and stays signed out', async () => {
  mockFetch(problem(400, 'Email or password is incorrect'));
  const { result } = await renderHook(() => useLogIn(), { wrapper });
  await act(async () => result.current.mutate(credentials));
  await waitFor(() =>
    expect(result.current.error).toMatchObject({
      status: 400,
      detail: 'Email or password is incorrect',
    }),
  );
  expect(session.getState().status).toBe('signedOut');
});

describe.each([
  ['useLogIn', useLogIn],
  ['useSignUp', useSignUp],
])('%s', (_, useHook) => {
  const render = () => renderHook(() => ({ auth: useHook(), state: useSession() }), { wrapper });

  test('says to update the app after a 426, even if the session has expired', async () => {
    session.signIn(tokensFor(ACCOUNT_A, 'first'));
    mockFetch(signInAgain(), signInAgain());
    await expect(session.request('GET', '/v1/sync/pull')).rejects.toThrow();
    const { result } = await render();
    expect(syncBlockedMessage(result.current.state)).toBe('Sign in to resume sync');

    mockFetch(updateApp(), reply(200, tokensFor(ACCOUNT_A, 'second')));
    await act(async () => {
      await expect(result.current.auth.mutateAsync(credentials)).rejects.toMatchObject({
        status: 426,
      });
    });
    expect(syncBlockedMessage(result.current.state)).toBe('Please update Cents to keep syncing');

    await act(() => result.current.auth.mutateAsync(credentials));
    expect(syncBlockedMessage(result.current.state)).toBeNull();
  });

  test('fails and stays signed out if secure storage can’t be written', async () => {
    mockFetch(reply(200, tokensFor(ACCOUNT_A, 'first')));
    const { result } = await render();
    jest.mocked(SecureStore.setItem).mockImplementationOnce(() => {
      throw new Error('Keystore error');
    });
    await act(async () => {
      await expect(result.current.auth.mutateAsync(credentials)).rejects.toThrow('Keystore error');
    });
    expect(result.current.state.status).toBe('signedOut');
  });

  test('fails and stays signed out if the access token can’t be read', async () => {
    mockFetch(reply(200, { accessToken: 'not-a-jwt', refreshToken: 'refresh' }));
    const { result } = await render();
    await act(async () => {
      await expect(result.current.auth.mutateAsync(credentials)).rejects.toThrow();
    });
    expect(result.current.state.status).toBe('signedOut');
    expect(SecureStore.getItem('session') ?? '').not.toContain('refresh');
  });
});
