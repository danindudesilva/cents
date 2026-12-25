import { useMutation } from '@tanstack/react-query';

import type { Credentials } from '../domain/credentials';
import { session } from '../session/session';

// TanStack Query is only for calls that need a connection, like these (ADR-001). Expenses and budgets
// come from SQLite.

export const useLogIn = () => useSignIn('/v1/auth/login');
export const useSignUp = () => useSignIn('/v1/auth/signup');

function useSignIn(path: string) {
  return useMutation({
    mutationFn: (credentials: Credentials) => session.signInAt(path, credentials),
    // Drops the password from the mutation cache once the screen closes. Until then, `reset()` does.
    gcTime: 0,
  });
}
