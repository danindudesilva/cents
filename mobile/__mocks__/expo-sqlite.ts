import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

// Jest uses this file instead of expo-sqlite, whose native code only runs on a phone. It runs real
// SQLite on real files. It has only the methods we use, so add more as the app needs them.

/** Each test file gets its own folder. */
export const defaultDatabaseDirectory = mkdtempSync(join(tmpdir(), 'cents-db-'));

class SQLiteDatabase {
  private readonly db: DatabaseSync;

  constructor(readonly databasePath: string) {
    this.db = new DatabaseSync(databasePath);
    // The default is FULL, which would hide it if the app stopped setting that itself.
    this.db.exec('PRAGMA synchronous = NORMAL');
  }

  execSync(source: string): void {
    this.db.exec(source);
  }

  runSync(source: string, ...params: SQLInputValue[]): void {
    this.db.prepare(source).run(...params);
  }

  getFirstSync<T>(source: string, ...params: SQLInputValue[]): T | null {
    return (this.db.prepare(source).get(...params) as T | undefined) ?? null;
  }

  getAllSync<T>(source: string, ...params: SQLInputValue[]): T[] {
    return this.db.prepare(source).all(...params) as T[];
  }

  // The same steps as the real one.
  withTransactionSync(task: () => void): void {
    try {
      this.execSync('BEGIN');
      task();
      this.execSync('COMMIT');
    } catch (error) {
      try {
        this.execSync('ROLLBACK');
      } catch {
        // SQLite may already have rolled back.
      }
      throw error;
    }
  }

  closeSync(): void {
    this.db.close();
  }
}

export function openDatabaseSync(databaseName: string): SQLiteDatabase {
  return new SQLiteDatabase(
    databaseName === ':memory:' ? databaseName : join(defaultDatabaseDirectory, databaseName),
  );
}
