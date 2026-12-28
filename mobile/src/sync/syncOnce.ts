import type { SQLiteDatabase } from 'expo-sqlite';

import { nextBatch } from '../db/changeQueue';
import { type Refusal, saveRefusal } from '../db/refusals';
import type { Session } from '../session/session';
import { applyOutcome, applyPage, type Outcome, type PullPage } from './serverChanges';

/**
 * Pushes every queued change, then pulls what is new (ADR-002). Throws what `request` throws. What was
 * saved before that stays, and calling this again goes on from there.
 *
 * `onSaved` is called each time the database has changed, with what the server just refused.
 * Refusals are also saved, in case the app stops before it can show them.
 */
export async function syncOnce(
  db: SQLiteDatabase,
  request: Session['request'],
  onSaved: (refusals: Refusal[]) => void,
): Promise<void> {
  // Each batch waits for the one before: its changes can need the versions that one produced.
  for (let batch = nextBatch(db); batch.length > 0; batch = nextBatch(db)) {
    const { outcomes } = await request<{ outcomes: Outcome[] }>('POST', '/v1/sync/push', {
      changes: batch,
    });
    const refusals: Refusal[] = [];
    // One transaction, because each one waits for the disk.
    db.withTransactionSync(() => {
      for (const change of batch) {
        const outcome = outcomes.find(({ changeId }) => changeId === change.changeId);
        if (!outcome) {
          // Going on would send the same batch forever.
          throw new Error('The server gave no outcome for a change');
        }
        const refusal = applyOutcome(db, change, outcome);
        if (refusal) {
          saveRefusal(db, refusal);
          refusals.push(refusal);
        }
      }
    });
    onSaved(refusals);
  }

  let page: PullPage;
  do {
    const { cursor } = db.getFirstSync<{ cursor: number | null }>('SELECT cursor FROM sync_state')!;
    const query = cursor === null ? '' : `?cursor=${cursor}`;
    page = await request<PullPage>('GET', `/v1/sync/pull${query}`);
    db.withTransactionSync(() => applyPage(db, page));
    onSaved([]);
  } while (page.hasMore);
}
