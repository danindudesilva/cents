import NetInfo from '@react-native-community/netinfo';
import type { SQLiteDatabase } from 'expo-sqlite';
import { AppState } from 'react-native';

import { ApiError } from '../api/http';
import type { Refusal } from '../db/refusals';
import type { Session } from '../session/session';
import { syncOnce } from './syncOnce';

const FIRST_RETRY_MS = 5_000;
const MAX_RETRY_MS = 5 * 60_000;

/**
 * `failed`: the last sync failed and will be tried again (E5). Why sync can't run at all is in the
 * session's state.
 */
export type SyncState = { status: 'idle' | 'syncing' | 'failed' };

export type SyncEngine = ReturnType<typeof createSyncEngine>;

/** Decides when to sync one account's database (SPEC §5), one pass at a time. */
export function createSyncEngine(
  db: SQLiteDatabase,
  accountId: string,
  session: Pick<Session, 'request' | 'getState' | 'subscribe'>,
) {
  let state: SyncState = { status: 'idle' };
  const listeners = new Set<() => void>();
  const refusalListeners = new Set<(refusal: Refusal) => void>();
  let connected = false;
  let running = false;
  /** Something asked for a sync while one was running, which may have been too late for it. */
  let again = false;
  let stopped = false;
  /** Retries since the last success, or since something made another try worthwhile. */
  let retries = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;

  /** Only this account counts. Another one's session would send this account's data to it (AC-SET-06). */
  function isSignedIn(): boolean {
    const current = session.getState();
    return current.status === 'signedIn' && current.accountId === accountId;
  }

  /** Always a new object, so that screens also read the database again when only the data changed. */
  function setStatus(status: SyncState['status']): void {
    state = { status };
    listeners.forEach((listener) => listener());
  }

  /** Syncs now, or once more after the sync that is running. */
  async function syncNow(): Promise<void> {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        // Without a session, changes would be marked as sent, and later edits would not merge into them.
        if (stopped || !isSignedIn()) {
          break;
        }
        await runOnce();
      } while (again);
    } finally {
      running = false;
    }
  }

  async function runOnce(): Promise<void> {
    clearTimeout(retry);
    try {
      setStatus('syncing');
      await syncOnce(db, request, (refusals) => {
        setStatus('syncing');
        refusals.forEach((refusal) => refusalListeners.forEach((listener) => listener(refusal)));
      });
      retries = 0;
      setStatus('idle');
    } catch (error) {
      if (!stopped) {
        handle(error);
      }
    }
  }

  function handle(error: unknown): void {
    const tooOld = error instanceof ApiError && error.status === 426;
    // Not every SessionExpiredError: the user may have signed in again during the sync.
    if (tooOld || !isSignedIn()) {
      // Waits for the user to sign in or update the app (E9, E17). The queue stays.
      setStatus('idle');
      return;
    }
    retry = setTimeout(
      () => {
        // Only here: a sync that a saved change started must not make the wait longer.
        retries++;
        changed();
      },
      Math.min(FIRST_RETRY_MS * 2 ** retries, MAX_RETRY_MS),
    );
    setStatus('failed');
  }

  /** `session.request`, but an answer that comes after `stop` never reaches the closed database. */
  async function request<T>(...args: Parameters<Session['request']>): Promise<T> {
    const answer = await session.request<T>(...args);
    if (stopped) {
      throw new Error('Sync has stopped');
    }
    return answer;
  }

  /** Syncs if there is a connection. Otherwise its return does. Call it after each saved change. */
  function changed(): void {
    if (connected) {
      void syncNow();
    }
  }

  /** Something may have ended the failures, so after another one the wait starts over. */
  function resume(): void {
    retries = 0;
    changed();
  }

  /** Starts syncing by itself, until the returned function is called. Call it once. */
  function start(): () => void {
    // Reports the current state first, so this also syncs when the app opens.
    let unreachable = false;
    const stopConnection = NetInfo.addEventListener(({ isConnected, isInternetReachable }) => {
      const reconnected = !connected || (unreachable && isInternetReachable === true);
      // Null means it isn't known, so try. Also try without internet access, as that report can be wrong.
      connected = isConnected !== false;
      if (isInternetReachable !== null) {
        unreachable = !isInternetReachable;
      }
      if (reconnected) {
        resume();
      }
    });
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        resume();
      }
    });
    let wasSignedIn = isSignedIn();
    const stopSession = session.subscribe(() => {
      const before = wasSignedIn;
      wasSignedIn = isSignedIn();
      if (wasSignedIn && !before) {
        changed();
      }
    });
    return () => {
      stopped = true;
      clearTimeout(retry);
      stopConnection();
      appState.remove();
      stopSession();
    };
  }

  return {
    start,
    changed,
    syncNow() {
      retries = 0;
      void syncNow();
    },
    getState: () => state,
    /** Calls the listener when the status changes or data was saved, until the returned function is called. */
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Calls the listener for each change the server refuses, until the returned function is called. */
    onRefused(listener: (refusal: Refusal) => void): () => void {
      refusalListeners.add(listener);
      return () => refusalListeners.delete(listener);
    },
  };
}
