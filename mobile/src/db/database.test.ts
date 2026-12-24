import { copyFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { defaultDatabaseDirectory, openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

import { openAccountDatabase } from './database';

const ACCOUNT_A = '0b6f1c1e-6f0e-4c39-9a52-3f1f6f1f0a01';
const ACCOUNT_B = '0b6f1c1e-6f0e-4c39-9a52-3f1f6f1f0a02';

const openDatabases: SQLiteDatabase[] = [];

function open(accountId: string): SQLiteDatabase {
  const db = openAccountDatabase(accountId);
  openDatabases.push(db);
  return db;
}

function closeAll() {
  openDatabases.splice(0).forEach((db) => db.closeSync());
}

afterEach(closeAll);

function addExpense(db: SQLiteDatabase, id: string) {
  db.runSync(
    `INSERT INTO expense (id, category_code, amount_minor, currency, expense_date, note)
     VALUES (?, 'TRANSPORT', 50000, 'LKR', '2026-12-24', 'Bus')`,
    id,
  );
}

function expenseIds(db: SQLiteDatabase): string[] {
  return db.getAllSync<{ id: string }>('SELECT id FROM expense ORDER BY id').map(({ id }) => id);
}

function contents(db: SQLiteDatabase) {
  return {
    expenses: expenseIds(db),
    budgets: db.getAllSync('SELECT category_code, amount_minor FROM budget'),
    queue: db.getAllSync('SELECT change_id FROM change_queue'),
    syncState: db.getAllSync('SELECT cursor, last_synced_at FROM sync_state'),
  };
}

test('AC-SET-06: another account never sees the first account’s data, which is still there later', () => {
  const a = open(ACCOUNT_A);
  addExpense(a, 'expense-1');
  a.execSync(`
    INSERT INTO budget (category_code, effective_month, amount_minor, currency, version)
      VALUES ('TRANSPORT', '2026-12', 900000, 'LKR', 0);
    INSERT INTO change_queue (change_id, entity_type, op, record_id, payload)
      VALUES ('change-1', 'expense', 'create', 'expense-1', '{}');
    UPDATE sync_state SET cursor = 42, last_synced_at = 1000;
  `);
  const dataOfA = {
    expenses: ['expense-1'],
    budgets: [{ category_code: 'TRANSPORT', amount_minor: 900000 }],
    queue: [{ change_id: 'change-1' }],
    syncState: [{ cursor: 42, last_synced_at: 1000 }],
  };
  expect(contents(a)).toEqual(dataOfA);
  closeAll();

  const b = open(ACCOUNT_B);
  expect(b.databasePath).not.toBe(a.databasePath);
  expect(contents(b)).toEqual({
    expenses: [],
    budgets: [],
    queue: [],
    syncState: [{ cursor: null, last_synced_at: null }],
  });
  closeAll();

  const aAgain = open(ACCOUNT_A);
  expect(aAgain.databasePath).toBe(a.databasePath);
  expect(contents(aAgain)).toEqual(dataOfA);
});

test.each(['', '../x', 'me@example.com', `${ACCOUNT_A}/x`, `${ACCOUNT_A}\n`])(
  'AC-SET-06: refuses %j as an account ID and creates no file',
  (accountId) => {
    const before = readdirSync(defaultDatabaseDirectory);
    expect(() => open(accountId)).toThrow('Account ID must be a UUID');
    expect(readdirSync(defaultDatabaseDirectory)).toEqual(before);
  },
);

test('uses WAL with synchronous=FULL on every open', () => {
  for (let i = 0; i < 2; i++) {
    const db = open(ACCOUNT_A);
    expect(db.getFirstSync('PRAGMA journal_mode')).toEqual({ journal_mode: 'wal' });
    expect(db.getFirstSync('PRAGMA synchronous')).toEqual({ synchronous: 2 }); // 2 is FULL.
    closeAll();
  }
});

test('a kill keeps every committed change and drops an unfinished one', () => {
  const accountId = '0b6f1c1e-6f0e-4c39-9a52-3f1f6f1f0a03';
  const killedAccountId = '0b6f1c1e-6f0e-4c39-9a52-3f1f6f1f0a04';
  const db = open(accountId);
  addExpense(db, 'committed');
  // With almost no cache, SQLite writes the unfinished change to the file before the commit.
  db.execSync('PRAGMA cache_size = 1; BEGIN');
  addExpense(db, 'unfinished');
  db.runSync('UPDATE expense SET note = ?', 'unfinished note '.repeat(10_000));
  expect(readFileSync(`${db.databasePath}-wal`).includes('unfinished note')).toBe(true);

  // The files as a kill would leave them: the database was never closed.
  for (const suffix of ['', '-wal']) {
    copyFileSync(
      db.databasePath + suffix,
      join(defaultDatabaseDirectory, `account-${killedAccountId}.db${suffix}`),
    );
  }

  expect(open(killedAccountId).getAllSync('SELECT id, note FROM expense')).toEqual([
    { id: 'committed', note: 'Bus' },
  ]);
});

test('closes the database if it cannot be opened fully', () => {
  const accountId = '0b6f1c1e-6f0e-4c39-9a52-3f1f6f1f0a05';
  const newer = openDatabaseSync(`account-${accountId}.db`);
  newer.execSync('PRAGMA user_version = 999');
  const closeSync = jest.spyOn(Object.getPrototypeOf(newer), 'closeSync');
  newer.closeSync();

  expect(() => open(accountId)).toThrow('newer version of the app');
  expect(closeSync).toHaveBeenCalledTimes(2);
  closeSync.mockRestore();
});
