import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';

import { useAccountDatabase } from '../db/AccountDatabase';
import { session } from '../session/session';
import { createSyncEngine, type SyncEngine, type SyncState } from './syncEngine';

const SyncContext = createContext<SyncEngine | null>(null);

type Props = { accountId: string; children: ReactNode };

/** Syncs the account's database while its screens are shown. */
export function SyncProvider({ accountId, children }: Props) {
  const db = useAccountDatabase();
  const [engine] = useState(() => createSyncEngine(db, accountId, session));
  useEffect(() => engine.start(), [engine]);
  return <SyncContext value={engine}>{children}</SyncContext>;
}

export function useSync(): SyncEngine {
  const engine = useContext(SyncContext);
  if (!engine) {
    throw new Error('Sync is not running');
  }
  return engine;
}

/** Also renders the screen again when sync has saved data, so it can read the database again. */
export function useSyncState(): SyncState {
  const { subscribe, getState } = useSync();
  return useSyncExternalStore(subscribe, getState);
}
