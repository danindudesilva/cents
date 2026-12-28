import type { SQLiteDatabase } from 'expo-sqlite';

import type { QueuedChange } from './changeQueue';

/** A change the user made that the server refused, so the user has to hear of it. */
export type Refusal = {
  outcome: 'conflict' | 'deleted' | 'rejected';
  /** The user's last change to the record: it can be later than the one refused. */
  change: QueuedChange;
};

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
export function getRefusals(db: SQLiteDatabase): Refusal[] {
  return db
    .getAllSync<{
      outcome: Refusal['outcome'];
      change: string;
    }>('SELECT outcome, change FROM refusal ORDER BY id')
    .map(({ outcome, change }) => ({ outcome, change: JSON.parse(change) }));
}
