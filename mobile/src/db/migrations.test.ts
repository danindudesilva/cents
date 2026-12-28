import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

import { migrate, MIGRATIONS } from './migrations';

let db: SQLiteDatabase;

beforeEach(() => {
  db = openDatabaseSync(':memory:');
});

afterEach(() => db.closeSync());

function version(): number {
  return db.getFirstSync<{ user_version: number }>('PRAGMA user_version')!.user_version;
}

function tables(): string[] {
  return db
    .getAllSync<{ name: string }>(
      "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name",
    )
    .map(({ name }) => name);
}

describe('migrate', () => {
  const first = 'CREATE TABLE one (id INTEGER) STRICT; INSERT INTO one VALUES (1);';
  const second = 'ALTER TABLE one ADD COLUMN extra TEXT;';
  const third = "UPDATE one SET extra = 'x';";

  test('brings a new database to the latest version', () => {
    migrate(db);
    expect(version()).toBe(MIGRATIONS.length);
    expect(tables()).toEqual(['budget', 'change_queue', 'expense', 'refusal', 'sync_state']);
  });

  test('runs only the missing migrations, in order, and keeps the data', () => {
    migrate(db, [first]);
    migrate(db, [first, second, third]);
    expect(version()).toBe(3);
    // `first` would fail if it ran twice, and `third` if it ran before `second`.
    expect(db.getAllSync('SELECT * FROM one')).toEqual([{ id: 1, extra: 'x' }]);
  });

  test('does nothing when the database is up to date', () => {
    migrate(db, [first]);
    migrate(db, [first]);
    expect(version()).toBe(1);
    expect(db.getAllSync('SELECT * FROM one')).toEqual([{ id: 1 }]);
  });

  test('undoes a failed migration completely, so it can run again', () => {
    const broken = 'CREATE TABLE two (id INTEGER) STRICT; INSERT INTO missing VALUES (1);';
    expect(() => migrate(db, [first, broken])).toThrow('missing');
    expect(version()).toBe(1);
    expect(tables()).toEqual(['one']);

    migrate(db, [first, 'CREATE TABLE two (id INTEGER) STRICT;']);
    expect(version()).toBe(2);
    expect(tables()).toEqual(['one', 'two']);
  });

  test('undoes a migration whose version was not saved', () => {
    const execSync = db.execSync.bind(db);
    const spy = jest.spyOn(db, 'execSync').mockImplementation((source) => {
      if (source.startsWith('PRAGMA user_version')) {
        throw new Error('stopped');
      }
      execSync(source);
    });
    expect(() => migrate(db, [first])).toThrow('stopped');
    spy.mockRestore();
    expect(version()).toBe(0);
    expect(tables()).toEqual([]);
  });

  test('refuses a database from a newer app and leaves it alone', () => {
    migrate(db, [first, second]);
    expect(() => migrate(db, [first])).toThrow('newer version of the app');
    expect(version()).toBe(2);
    expect(db.getAllSync('SELECT * FROM one')).toEqual([{ id: 1, extra: null }]);
  });
});

describe('schema', () => {
  beforeEach(() => migrate(db));

  function addExpense(amountMinor: number) {
    db.runSync(
      `INSERT INTO expense (id, category_code, amount_minor, currency, expense_date)
       VALUES ('expense-1', 'TRANSPORT', ?, 'LKR', '2026-12-24')`,
      amountMinor,
    );
  }

  function addBudget(amountMinor: number | null, currency: string | null) {
    db.runSync(
      `INSERT INTO budget (category_code, effective_month, amount_minor, currency, version)
       VALUES ('TRANSPORT', '2026-12', ?, ?, 0)`,
      amountMinor,
      currency,
    );
  }

  test('a new expense is manual, has an empty note and no server version', () => {
    addExpense(50000);
    expect(db.getFirstSync('SELECT source, note, version FROM expense')).toEqual({
      source: 'MANUAL',
      note: '',
      version: null,
    });
  });

  test.each([100.5, 0, -100])('refuses an amount of %d', (amountMinor) => {
    expect(() => addExpense(amountMinor)).toThrow();
    expect(() => addBudget(amountMinor, 'LKR')).toThrow();
  });

  test('a cleared budget has neither an amount nor a currency', () => {
    expect(() => addBudget(null, 'LKR')).toThrow('CHECK');
    expect(() => addBudget(50000, null)).toThrow('CHECK');
    addBudget(null, null);
  });

  test('a category has one budget per month', () => {
    addBudget(50000, 'LKR');
    expect(() => addBudget(60000, 'LKR')).toThrow('UNIQUE');
  });

  test('a change ID is queued only once', () => {
    const add = () =>
      db.runSync(
        `INSERT INTO change_queue (change_id, entity_type, op, record_id)
         VALUES ('change-1', 'expense', 'delete', 'expense-1')`,
      );
    add();
    expect(add).toThrow('UNIQUE');
  });

  test('sync state has exactly one row', () => {
    expect(db.getAllSync('SELECT cursor, last_synced_at FROM sync_state')).toEqual([
      { cursor: null, last_synced_at: null },
    ]);
    expect(() => db.runSync('INSERT INTO sync_state (id) VALUES (1)')).toThrow('UNIQUE');
    expect(() => db.runSync('INSERT INTO sync_state (id) VALUES (2)')).toThrow('CHECK');
  });
});
