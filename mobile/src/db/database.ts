import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

import { migrate } from './migrations';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * Opens the account's own database file, creating it the first time. No other account's data is in
 * it (AC-SET-06). Close it on logout; the file stays for the next login.
 */
export function openAccountDatabase(accountId: string): SQLiteDatabase {
  // It becomes a file name.
  if (!UUID.test(accountId)) {
    throw new Error('Account ID must be a UUID');
  }
  const db = openDatabaseSync(`account-${accountId}.db`);
  try {
    // With FULL, a committed change survives the phone losing power (ADR-002).
    db.execSync('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
    migrate(db);
  } catch (error) {
    db.closeSync();
    throw error;
  }
  return db;
}
