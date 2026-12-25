import type { SQLiteDatabase } from 'expo-sqlite';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

import { openAccountDatabase } from './database';

const DatabaseContext = createContext<SQLiteDatabase | null>(null);

type Props = { accountId: string; children: ReactNode };

/** Keeps the account's database open while its screens are shown (AC-SET-06). */
export function AccountDatabaseProvider(props: Props) {
  // The key gives another account its own screens and database, with nothing left from the first.
  return <OpenDatabase key={props.accountId} {...props} />;
}

function OpenDatabase({ accountId, children }: Props) {
  const [db] = useState(() => openAccountDatabase(accountId));
  useEffect(() => () => db.closeSync(), [db]);
  return <DatabaseContext value={db}>{children}</DatabaseContext>;
}

/** The signed-in account's database. */
export function useAccountDatabase(): SQLiteDatabase {
  const db = useContext(DatabaseContext);
  if (!db) {
    throw new Error('No account database is open');
  }
  return db;
}
