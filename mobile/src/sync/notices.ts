import type { SQLiteDatabase } from 'expo-sqlite';

import { fromPayload, getExpense } from '../db/expenses';
import { getRefusals, type SavedRefusal } from '../db/refusals';
import { type CategoryCode, categoryLabel } from '../domain/categories';
import {
  changedElsewhere,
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
    return { text: deletedElsewhere(mine) };
  }
  const editAgain = current ? { expenseId: change.recordId } : undefined;
  if (outcome === 'conflict') {
    return { text: changedElsewhere(mine), editAgain };
  }
  if (current) {
    return { text: restoredFromServer(mine), editAgain };
  }
  // A rejected edit without an expense means it was deleted since, so adding it would bring it back.
  return {
    text: notSynced(mine),
    editAgain: change.op === 'create' ? { draft: mine, refusalId: id } : undefined,
  };
}
