import type { SQLiteDatabase } from 'expo-sqlite';

import { fromPayload, getExpense } from '../db/expenses';
import { getRefusals, type SavedRefusal } from '../db/refusals';
import { type CategoryCode, categoryLabel } from '../domain/categories';
import {
  changedElsewhere,
  currentVersion,
  deletedElsewhere,
  type ExpenseDetails,
  notSynced,
  restoredFromServer,
} from '../domain/expense';

/** Tells the user that the server refused a change (E6, E7, E8 and E16). */
export type Notice = {
  /** The refusal to remove once the user has seen this. */
  id: number;
  text: string;
  /** What is different in the version that is here now. */
  now?: string;
  /** The button that closes the notice, named for what that means for the user's change. */
  closeLabel: 'OK' | 'Keep this version' | 'Discard';
  /** What to open the expense form with: the expense as it is now, or one to add again. */
  editAgain?: { expenseId: string } | { draft: ExpenseDetails; refusalId: number };
};

/** The notice for the oldest refusal that the user has not seen. */
export function nextNotice(db: SQLiteDatabase): Notice | null {
  for (const refusal of getRefusals(db)) {
    const notice =
      refusal.change.entityType === 'budget' ? budgetNotice(refusal) : expenseNotice(db, refusal);
    if (notice) {
      return { id: refusal.id, ...notice };
    }
  }
  return null;
}

/** Without the month or amount: the change is the last one queued, maybe not the last one the user made. */
function budgetNotice({ outcome, change }: SavedRefusal): Omit<Notice, 'id'> {
  const name = `Budget for ${categoryLabel(change.recordId as CategoryCode)}`;
  return {
    text:
      outcome === 'rejected'
        ? `Couldn't sync '${name}'. It has been restored from the server.`
        : `${name} was changed on another device`,
    closeLabel: 'OK',
  };
}

function expenseNotice(
  db: SQLiteDatabase,
  { id, outcome, change }: SavedRefusal,
): Omit<Notice, 'id'> | null {
  const current = getExpense(db, change.recordId);
  // A delete has no details, so it is named by the copy that came back.
  const mine = change.payload ? fromPayload(change.payload) : current;
  if (!mine) {
    // The user deleted it, and it has gone since.
    return null;
  }
  if (outcome === 'deleted') {
    return { text: deletedElsewhere(mine), closeLabel: 'OK' };
  }
  if (current) {
    return {
      text: outcome === 'conflict' ? changedElsewhere(mine) : restoredFromServer(mine),
      now: change.payload ? currentVersion(mine, current) : undefined,
      editAgain: { expenseId: change.recordId },
      closeLabel: 'Keep this version',
    };
  }
  if (outcome === 'conflict') {
    return { text: changedElsewhere(mine), closeLabel: 'OK' };
  }
  // Only a create: an edited expense that is gone was deleted since, so adding it would bring it back.
  return change.op === 'create'
    ? { text: notSynced(mine), editAgain: { draft: mine, refusalId: id }, closeLabel: 'Discard' }
    : { text: notSynced(mine), closeLabel: 'OK' };
}
