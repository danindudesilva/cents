import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * Each entry runs once, in order. Never edit or reorder one that has been released: add a new one.
 *
 * Tables are STRICT, so SQLite refuses a fractional amount.
 */
export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE expense (
    id            TEXT    PRIMARY KEY NOT NULL,
    category_code TEXT    NOT NULL,
    amount_minor  INTEGER NOT NULL CHECK (amount_minor > 0),
    currency      TEXT    NOT NULL,
    expense_date  TEXT    NOT NULL, -- YYYY-MM-DD
    note          TEXT    NOT NULL DEFAULT '',
    source        TEXT    NOT NULL DEFAULT 'MANUAL',
    version       INTEGER           -- NULL until the server accepts the create.
  ) STRICT;

  CREATE INDEX expense_date_idx ON expense (expense_date);

  -- A month's budget is the category's latest row with effective_month <= that month (ADR-004).
  CREATE TABLE budget (
    category_code   TEXT    NOT NULL,
    effective_month TEXT    NOT NULL, -- YYYY-MM
    amount_minor    INTEGER CHECK (amount_minor > 0), -- NULL means cleared.
    currency        TEXT,
    version         INTEGER NOT NULL, -- Rises per category, across its rows. 0: never set on the server.
    PRIMARY KEY (category_code, effective_month),
    CHECK ((amount_minor IS NULL) = (currency IS NULL))
  ) STRICT;

  -- Local changes the server has not confirmed yet, oldest first (ADR-002).
  CREATE TABLE change_queue (
    position     INTEGER PRIMARY KEY,
    change_id    TEXT    NOT NULL UNIQUE, -- The idempotency key.
    entity_type  TEXT    NOT NULL,
    op           TEXT    NOT NULL,
    record_id    TEXT    NOT NULL, -- The expense's ID, or the budget's category code.
    base_version INTEGER,          -- NULL for a create, or until the change in flight before it is done.
    payload      TEXT,             -- JSON. NULL for an expense delete.
    in_flight    INTEGER NOT NULL DEFAULT 0 CHECK (in_flight IN (0, 1)) -- Sent, so it must not change.
  ) STRICT;

  -- Always one row.
  CREATE TABLE sync_state (
    id             INTEGER PRIMARY KEY CHECK (id = 1),
    cursor         INTEGER, -- From the last pull. NULL: pull from the beginning.
    last_synced_at INTEGER  -- Milliseconds since 1970.
  ) STRICT;

  INSERT INTO sync_state (id) VALUES (1);
  `,
  `
  -- Changes the server refused, until the user has seen the notice (ADR-002).
  CREATE TABLE refusal (
    id      INTEGER PRIMARY KEY,
    outcome TEXT NOT NULL,
    change  TEXT NOT NULL -- JSON of the queued change.
  ) STRICT;
  `,
];

/** Brings the database up to date. `user_version` counts the migrations it has had. */
export function migrate(db: SQLiteDatabase, migrations: readonly string[] = MIGRATIONS): void {
  const { user_version: applied } = db.getFirstSync<{ user_version: number }>(
    'PRAGMA user_version',
  )!;
  if (applied > migrations.length) {
    throw new Error('The database was created by a newer version of the app');
  }
  for (let version = applied + 1; version <= migrations.length; version++) {
    // Together, so a kill between the two can't make a migration run twice.
    db.withTransactionSync(() => {
      db.execSync(migrations[version - 1]);
      db.execSync(`PRAGMA user_version = ${version}`);
    });
  }
}
