import { useSyncExternalStore } from 'react';

import { session, type SessionState } from './session';

export function useSession(): SessionState {
  return useSyncExternalStore(session.subscribe, session.getState);
}

/** Why sync can't run until the user does something (E9, E17), or null. */
export function syncBlockedMessage(state: SessionState): string | null {
  // First, because an outdated app can't sign in either.
  if (state.updateRequired) {
    return 'Please update Cents to keep syncing';
  }
  return state.status === 'expired' ? 'Sign in to resume sync' : null;
}
