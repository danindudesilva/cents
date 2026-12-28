import { uuid } from 'expo';
import type { SQLiteDatabase } from 'expo-sqlite';

/** The server's limit for one push. */
const MAX_BATCH = 100;

export type NewChange = {
  entityType: 'expense' | 'budget';
  op: 'create' | 'update' | 'delete' | 'set' | 'clear';
  /** The expense's ID, or the budget's category code. */
  recordId: string;
  /** The version the change was based on. Null for a create, or if it is not known yet. */
  baseVersion: number | null;
  payload: Record<string, unknown> | null;
};

/** A change as the server receives it. `changeId` is the idempotency key. */
export type QueuedChange = NewChange & { changeId: string };

type Entry = QueuedChange & { position: number; inFlight: boolean };

type EntryRow = {
  position: number;
  change_id: string;
  entity_type: NewChange['entityType'];
  op: NewChange['op'];
  record_id: string;
  base_version: number | null;
  payload: string | null;
  in_flight: number;
};

/**
 * Queues a change, or merges it into one that has not been sent (ADR-002). Call it in the
 * transaction that changes the row, so neither is saved without the other.
 */
export function enqueue(db: SQLiteDatabase, change: NewChange): void {
  const entries = entriesOf(db, change);
  const unsent = entries.find(
    (entry) =>
      !entry.inFlight &&
      // Undefined for an expense. Merging two months would lose the earlier one's value (ADR-004).
      entry.payload?.effectiveMonth === change.payload?.effectiveMonth,
  );
  const changeId = uuid.v4();
  const payload = change.payload && JSON.stringify(change.payload);

  if (!unsent) {
    db.runSync(
      `INSERT INTO change_queue (change_id, entity_type, op, record_id, base_version, payload)
       VALUES (?, ?, ?, ?, ?, ?)`,
      changeId,
      change.entityType,
      change.op,
      change.recordId,
      // Behind another change, the version is not known until that one is confirmed.
      entries.length > 0 ? null : change.baseVersion,
      payload,
    );
  } else if (unsent.op === 'create' && change.op === 'delete') {
    db.runSync('DELETE FROM change_queue WHERE position = ?', unsent.position);
  } else {
    // The server has not seen the record, so an edited create is still a create.
    const op = unsent.op === 'create' ? 'create' : change.op;
    db.runSync(
      'UPDATE change_queue SET change_id = ?, op = ?, payload = ? WHERE position = ?',
      changeId,
      op,
      payload,
      unsent.position,
    );
  }
}

/**
 * The changes to push now, oldest first and one per record. They stay in flight until each is
 * confirmed, dropped or rejected. Until then this returns the same ones, so a retry can't apply a
 * change twice.
 */
export function nextBatch(db: SQLiteDatabase): QueuedChange[] {
  const unfinished = inFlight(db);
  if (unfinished.length > 0) {
    return unfinished.map(toChange);
  }
  db.runSync(
    `UPDATE change_queue SET in_flight = 1 WHERE position IN (
       SELECT MIN(position) FROM change_queue
       GROUP BY entity_type, record_id ORDER BY MIN(position) LIMIT ?)`,
    MAX_BATCH,
  );
  return inFlight(db).map(toChange);
}

/**
 * The server applied the change (`applied` or `duplicate`), which produced `version`. Call it in a
 * transaction.
 */
export function confirmChange(db: SQLiteDatabase, changeId: string, version: number): void {
  const sent = findInFlight(db, changeId);
  db.runSync('DELETE FROM change_queue WHERE position = ?', sent.position);
  if (sent.entityType === 'expense') {
    db.runSync('UPDATE expense SET version = ? WHERE id = ?', version, sent.recordId);
  } else {
    db.runSync(
      'UPDATE budget SET version = ? WHERE category_code = ? AND effective_month = ?',
      version,
      sent.recordId,
      String(sent.payload?.effectiveMonth),
    );
  }
  const [next] = entriesOf(db, sent);
  if (next) {
    db.runSync(
      'UPDATE change_queue SET base_version = ? WHERE position = ?',
      version,
      next.position,
    );
  }
}

/**
 * The record was changed or deleted on another phone (`conflict` or `deleted`). Removes the change and
 * the record's later ones, which were based on it, and returns them all, oldest first. The caller restores the
 * rows from the server copy. To do both in one transaction, call this inside it.
 */
export function dropChange(db: SQLiteDatabase, changeId: string): QueuedChange[] {
  const sent = findInFlight(db, changeId);
  const dropped = entriesOf(db, sent);
  db.runSync(
    'DELETE FROM change_queue WHERE entity_type = ? AND record_id = ?',
    sent.entityType,
    sent.recordId,
  );
  return dropped.map(toChange);
}

/**
 * The server refused the change itself (`rejected`), so its version of the record is unchanged. Removes
 * only this change; the next one for the record takes its place. Call it in the transaction that
 * restores the row. Leave the row alone if a queued change is for that same row: for a budget, the
 * same month, not just the same category.
 *
 * Not for a create rejected with ID_TAKEN when the server returns its copy: that create was applied
 * and its key has expired, so confirm it with version 1.
 */
export function rejectChange(db: SQLiteDatabase, changeId: string): void {
  const sent = findInFlight(db, changeId);
  db.runSync('DELETE FROM change_queue WHERE position = ?', sent.position);
  const [next] = entriesOf(db, sent);
  if (!next) {
    return;
  }
  if (sent.op === 'create' && next.op === 'delete') {
    // The server never had the expense.
    db.runSync('DELETE FROM change_queue WHERE position = ?', next.position);
    return;
  }
  db.runSync(
    'UPDATE change_queue SET op = ?, base_version = ? WHERE position = ?',
    sent.op === 'create' ? 'create' : next.op,
    sent.baseVersion,
    next.position,
  );
}

/** Whether the server has yet to settle a change to this row. A budget has a row for each month. */
export function hasQueuedChange(
  db: SQLiteDatabase,
  entityType: NewChange['entityType'],
  recordId: string,
  effectiveMonth?: string,
): boolean {
  return entriesOf(db, { entityType, recordId }).some(
    ({ payload }) => payload?.effectiveMonth === effectiveMonth,
  );
}

function entriesOf(
  db: SQLiteDatabase,
  { entityType, recordId }: Pick<NewChange, 'entityType' | 'recordId'>,
): Entry[] {
  return db
    .getAllSync<EntryRow>(
      'SELECT * FROM change_queue WHERE entity_type = ? AND record_id = ? ORDER BY position',
      entityType,
      recordId,
    )
    .map(toEntry);
}

function inFlight(db: SQLiteDatabase): Entry[] {
  return db
    .getAllSync<EntryRow>('SELECT * FROM change_queue WHERE in_flight = 1 ORDER BY position')
    .map(toEntry);
}

function findInFlight(db: SQLiteDatabase, changeId: string): Entry {
  const row = db.getFirstSync<EntryRow>(
    'SELECT * FROM change_queue WHERE change_id = ? AND in_flight = 1',
    changeId,
  );
  if (!row) {
    throw new Error('The change is not in flight');
  }
  return toEntry(row);
}

function toEntry(row: EntryRow): Entry {
  return {
    position: row.position,
    changeId: row.change_id,
    entityType: row.entity_type,
    op: row.op,
    recordId: row.record_id,
    baseVersion: row.base_version,
    payload: row.payload === null ? null : JSON.parse(row.payload),
    inFlight: row.in_flight === 1,
  };
}

function toChange({ position, inFlight, ...change }: Entry): QueuedChange {
  return change;
}
