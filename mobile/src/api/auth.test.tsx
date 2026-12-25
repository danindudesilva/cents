import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { session } from '../session/session';
import { useSession } from '../session/useSession';
import { useLogIn, useSignUp } from './auth';
import { ACCOUNT_A, mockFetch, problem, reply, tokensFor } from './testFixtures';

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
