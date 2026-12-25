import { useMutation } from '@tanstack/react-query';

import { session, type Tokens } from '../session/session';
import { send } from './http';

// TanStack Query is only for calls that need a connection, like these (ADR-001). Expenses and budgets
// come from SQLite.

export type Credentials = { email: string; password: string };

export const useLogIn = () => useSignIn('/v1/auth/login');
export const useSignUp = () => useSignIn('/v1/auth/signup');

function useSignIn(path: string) {
  return useMutation({
    mutationFn: async (credentials: Credentials) =>
      session.signIn(await send<Tokens>('POST', path, { body: credentials })),
    // Don't keep the password in the mutation cache.
    gcTime: 0,
  });
}
