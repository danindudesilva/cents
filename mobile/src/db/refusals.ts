import type { SQLiteDatabase } from 'expo-sqlite';

import type { QueuedChange } from './changeQueue';

/** A change the user made that the server refused, so the user has to hear of it. */
export type Refusal = {
  outcome: 'conflict' | 'deleted' | 'rejected';
  /** The user's last change to the record: it can be later than the one refused. */
  change: QueuedChange;
};

export type SavedRefusal = Refusal & { id: number };

/**
 * Keeps a refusal until the user has seen it. Call it in the transaction that removes the change from the
 * queue, or a kill between the two would lose the change without a word.
 */
export function saveRefusal(db: SQLiteDatabase, { outcome, change }: Refusal): void {
  db.runSync(
    'INSERT INTO refusal (outcome, change) VALUES (?, ?)',
    outcome,
    JSON.stringify(change),
  );
}

/** Oldest first. */
export function getRefusals(db: SQLiteDatabase): SavedRefusal[] {
  return db
    .getAllSync<{
      id: number;
      outcome: Refusal['outcome'];
      change: string;
    }>('SELECT id, outcome, change FROM refusal ORDER BY id')
    .map(({ id, outcome, change }) => ({ id, outcome, change: JSON.parse(change) }));
}

/** Call it once the user has seen the notice. */
export function removeRefusal(db: SQLiteDatabase, id: number): void {
  db.runSync('DELETE FROM refusal WHERE id = ?', id);
}

/** Call it when the expense's form has told the user itself, so that the notice doesn't repeat it. */
export function removeRefusalsOf(db: SQLiteDatabase, expenseId: string): void {
  db.runSync("DELETE FROM refusal WHERE json_extract(change, '$.recordId') = ?", expenseId);
}
