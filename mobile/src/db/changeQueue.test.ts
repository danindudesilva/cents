import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

import type { ExpenseDetails } from '../domain/expense';
import { expenseAmount } from '../domain/money';
import { confirmChange, dropChange, nextBatch, rejectChange } from './changeQueue';
import { openAccountDatabase } from './database';
import { createExpense, deleteExpense, updateExpense } from './expenses';
import { migrate } from './migrations';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

let db: SQLiteDatabase;

beforeEach(() => {
  db = openDatabaseSync(':memory:');
  migrate(db);
});

afterEach(() => db.closeSync());

function details(rupees: number): ExpenseDetails {
  return {
    amount: expenseAmount(rupees * 100, 'LKR'),
    category: 'TRANSPORT',
    date: '2026-12-24',
    note: 'Bus',
  };
}

function payload(rupees: number) {
  return {
    amountMinor: rupees * 100,
    currency: 'LKR',
    categoryCode: 'TRANSPORT',
    date: '2026-12-24',
    note: 'Bus',
  };
}

/** An expense the server already has, with nothing queued. */
function syncedExpense(version: number): string {
  const id = createExpense(db, details(1));
  const [create] = nextBatch(db);
  confirmChange(db, create.changeId, version);
  return id;
}

type Entry = { change_id: string; op: string; record_id: string; base_version: number | null };

function queue(): Entry[] {
  return db.getAllSync<Entry>(
    'SELECT change_id, op, record_id, base_version FROM change_queue ORDER BY position',
  );
}

function versionOf(id: string) {
  return db.getFirstSync('SELECT version FROM expense WHERE id = ?', id);
}

describe('change IDs', () => {
  test('a change has its ID as soon as it is saved, and sending does not alter it', () => {
    createExpense(db, details(1));
    const saved = queue()[0].change_id;
    expect(saved).toMatch(UUID);
    expect(nextBatch(db)[0].changeId).toBe(saved);
  });

  test('every absorbed edit gives the entry a new ID', () => {
    const id = createExpense(db, details(1));
    const ids = [queue()[0].change_id];
    for (const rupees of [2, 3]) {
      updateExpense(db, id, details(rupees));
      ids.push(queue()[0].change_id);
    }
    expect(new Set(ids).size).toBe(3);
  });
});

describe('coalescing an unsent entry', () => {
  test('create then edit is a create with the last values', () => {
    const id = createExpense(db, details(1));
    updateExpense(db, id, details(2));
    expect(nextBatch(db)).toEqual([
      {
        changeId: expect.any(String),
        entityType: 'expense',
        op: 'create',
        recordId: id,
        baseVersion: null,
        payload: payload(2),
      },
    ]);
  });

  test('AC-EXP-13: several edits are one edit with the last values and the first base version', () => {
    const id = syncedExpense(4);
    for (const rupees of [2, 3, 4]) {
      updateExpense(db, id, details(rupees));
    }
    expect(nextBatch(db)).toEqual([
      {
        changeId: expect.any(String),
        entityType: 'expense',
        op: 'update',
        recordId: id,
        baseVersion: 4,
        payload: payload(4),
      },
    ]);
  });

  test('keeps the earliest base version even if the row has a newer one', () => {
    const id = syncedExpense(4);
    updateExpense(db, id, details(2));
    db.runSync('UPDATE expense SET version = 9 WHERE id = ?', id);
    updateExpense(db, id, details(3));
    expect(queue()).toEqual([expect.objectContaining({ base_version: 4 })]);
  });

  test('edit then delete is a delete with the first base version', () => {
    const id = syncedExpense(4);
    updateExpense(db, id, details(2));
    deleteExpense(db, id);
    expect(nextBatch(db)).toEqual([
      {
        changeId: expect.any(String),
        entityType: 'expense',
        op: 'delete',
        recordId: id,
        baseVersion: 4,
        payload: null,
      },
    ]);
  });

  test('create then delete leaves nothing to send', () => {
    const other = createExpense(db, details(1));
    const id = createExpense(db, details(2));
    updateExpense(db, id, details(3));
    deleteExpense(db, id);
    expect(queue().map((entry) => entry.record_id)).toEqual([other]);
  });

  test('keeps its position among other records', () => {
    const first = createExpense(db, details(1));
    const second = createExpense(db, details(2));
    updateExpense(db, first, details(3));
    expect(nextBatch(db).map((change) => change.recordId)).toEqual([first, second]);
  });
});

describe('a change behind one in flight', () => {
  test('waits without altering it, and gets its base version from the outcome', () => {
    const id = createExpense(db, details(1));
    const sent = nextBatch(db);
    updateExpense(db, id, details(2));
    updateExpense(db, id, details(3));

    // Still the change that was sent.
    expect(nextBatch(db)).toEqual(sent);
    expect(queue()).toEqual([
      expect.objectContaining({ op: 'create' }),
      expect.objectContaining({ op: 'update', base_version: null }),
    ]);

    confirmChange(db, sent[0].changeId, 1);
    expect(versionOf(id)).toEqual({ version: 1 });
    expect(nextBatch(db)).toEqual([
      expect.objectContaining({ op: 'update', baseVersion: 1, payload: payload(3) }),
    ]);
  });

  test('a delete behind a create in flight is sent, because the server may have the expense', () => {
    const id = createExpense(db, details(1));
    const [create] = nextBatch(db);
    updateExpense(db, id, details(2));
    deleteExpense(db, id);
    confirmChange(db, create.changeId, 1);
    expect(nextBatch(db)).toEqual([
      expect.objectContaining({ op: 'delete', recordId: id, baseVersion: 1, payload: null }),
    ]);
  });

  test('a change behind an edit in flight uses the version the edit produced', () => {
    const id = syncedExpense(4);
    updateExpense(db, id, details(2));
    const [edit] = nextBatch(db);
    updateExpense(db, id, details(3));
    confirmChange(db, edit.changeId, 5);
    expect(nextBatch(db)).toEqual([expect.objectContaining({ op: 'update', baseVersion: 5 })]);
  });

  test('AC-EXP-13: dropping the one in flight drops it too, so there is one conflict to report', () => {
    const id = syncedExpense(4);
    const other = createExpense(db, details(1));
    updateExpense(db, id, details(2));
    const sent = nextBatch(db);
    updateExpense(db, id, details(3));
    updateExpense(db, other, details(4));

    const edit = sent.find((change) => change.recordId === id)!;
    expect(dropChange(db, edit.changeId)).toEqual([
      edit,
      expect.objectContaining({ op: 'update', recordId: id, payload: payload(3) }),
    ]);
    expect(queue().map((entry) => entry.record_id)).toEqual([other, other]);
  });
});

describe('a change behind a rejected one', () => {
  test('an edit behind an edit is sent with the version the rejected one had', () => {
    const id = syncedExpense(4);
    updateExpense(db, id, details(2));
    const [edit] = nextBatch(db);
    updateExpense(db, id, details(3));
    rejectChange(db, edit.changeId);
    expect(nextBatch(db)).toEqual([
      expect.objectContaining({ op: 'update', baseVersion: 4, payload: payload(3) }),
    ]);
  });

  test('an edit behind a create becomes the create', () => {
    const id = createExpense(db, details(1));
    const [create] = nextBatch(db);
    updateExpense(db, id, details(2));
    rejectChange(db, create.changeId);
    expect(nextBatch(db)).toEqual([
      expect.objectContaining({
        op: 'create',
        recordId: id,
        baseVersion: null,
        payload: payload(2),
      }),
    ]);
  });

  test('a delete behind a create goes too, because the server never had the expense', () => {
    const id = createExpense(db, details(1));
    const [create] = nextBatch(db);
    deleteExpense(db, id);
    rejectChange(db, create.changeId);
    expect(queue()).toEqual([]);
  });

  test('other records keep their changes', () => {
    createExpense(db, details(1));
    const other = createExpense(db, details(2));
    const [create] = nextBatch(db);
    rejectChange(db, create.changeId);
    expect(queue().map((entry) => entry.record_id)).toEqual([other]);
  });
});

describe('batches', () => {
  test('is empty when nothing is queued', () => {
    expect(nextBatch(db)).toEqual([]);
  });

  test('has at most 100 changes, oldest first, and the rest go next', () => {
    const ids = Array.from({ length: 101 }, () => createExpense(db, details(1)));
    const batch = nextBatch(db);
    expect(batch.map((change) => change.recordId)).toEqual(ids.slice(0, 100));
    batch.forEach((change) => confirmChange(db, change.changeId, 1));
    expect(nextBatch(db).map((change) => change.recordId)).toEqual([ids[100]]);
  });

  test('only a change in flight has an outcome', () => {
    createExpense(db, details(1));
    const unsent = queue()[0].change_id;
    expect(() => confirmChange(db, unsent, 1)).toThrow('not in flight');
    expect(() => dropChange(db, unsent)).toThrow('not in flight');
    expect(() => rejectChange(db, unsent)).toThrow('not in flight');
    expect(queue()).toHaveLength(1);
  });

  test('AC-EXP-07: a cut-off batch is sent again unchanged, even after the app was killed', () => {
    const accountId = '0b6f1c1e-6f0e-4c39-9a52-3f1f6f1f0b01';
    const before = openAccountDatabase(accountId);
    const id = createExpense(before, details(1));
    const sent = nextBatch(before);
    before.closeSync();

    const after = openAccountDatabase(accountId);
    try {
      updateExpense(after, id, details(2));
      createExpense(after, details(3));
      expect(nextBatch(after)).toEqual(sent);

      confirmChange(after, sent[0].changeId, 1);
      expect(nextBatch(after).map((change) => change.op)).toEqual(['update', 'create']);
    } finally {
      after.closeSync();
    }
  });
});
