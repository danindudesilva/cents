import type { SQLiteDatabase } from 'expo-sqlite';

import type { QueuedChange } from './changeQueue';

/** A change the user made that the server refused, so the user has to hear of it. */
export type Refusal = {
  outcome: 'conflict' | 'deleted' | 'rejected';
  /**
   * The user's last change to the record: it can be later than the one refused. A create if the server
   * doesn't have the expense, so this is the only copy.
   */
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

/** The newest refusal's ID, to tell later ones apart. 0 if there are none. */
export function lastRefusalId(db: SQLiteDatabase): number {
  return getRefusals(db).at(-1)?.id ?? 0;
}

/**
 * Removes the expense's refusals that are newer than `after`. Call it when its form has told the user
 * itself, so that the notice doesn't repeat it. `after` keeps those from before the form was opened.
 * A new change to the expense removes them all, because the user has acted on the version that is here now.
 */
export function removeRefusalsOf(db: SQLiteDatabase, expenseId: string, after = 0): void {
  db.runSync(
    "DELETE FROM refusal WHERE json_extract(change, '$.recordId') = ? AND id > ?",
    expenseId,
    after,
  );
}
