import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

import { NetworkError } from '../api/http';
import { saveBudget } from '../db/budgets';
import {
  checkUnchanged,
  createExpense,
  deleteExpense,
  getExpense,
  updateExpense,
} from '../db/expenses';
import { migrate } from '../db/migrations';
import { getRefusals, type Refusal } from '../db/refusals';
import type { ExpenseDetails } from '../domain/expense';
import { expenseAmount } from '../domain/money';
import { createFakeServer, type SeenRequest } from './fakeServer';
import { syncOnce } from './syncOnce';

let server: ReturnType<typeof createFakeServer>;
/** Two phones on one account. */
let a: SQLiteDatabase;
let b: SQLiteDatabase;

function newPhone(): SQLiteDatabase {
  const db = openDatabaseSync(':memory:');
  migrate(db);
  return db;
}

beforeEach(() => {
  server = createFakeServer();
  a = newPhone();
  b = newPhone();
});

afterEach(() => {
  a.closeSync();
  b.closeSync();
});

const rupees = (amount: number) => expenseAmount(amount * 100, 'LKR');
const bus = (amount: number, changes: Partial<ExpenseDetails> = {}): ExpenseDetails => ({
  amount: rupees(amount),
  category: 'TRANSPORT',
  date: '2026-12-24',
  note: 'Bus',
  ...changes,
});
const TOO_LATE = { date: '2027-01-05' } as const;

/** Runs one pass and returns what the server refused. */
async function sync(db: SQLiteDatabase): Promise<Refusal[]> {
  const refusals: Refusal[] = [];
  await syncOnce(db, server.request, (refused) => refusals.push(...refused));
  return refusals;
}

/** An expense that both phones have. */
async function shared(amount = 1): Promise<string> {
  const id = createExpense(a, bus(amount));
  await sync(a);
  await sync(b);
  return id;
}

/** Runs `action` once, while the next request to `path` is on its way. */
function during(path: 'push' | 'pull', action: () => void) {
  server.before = (request) => {
    if (request.path.startsWith(`/v1/sync/${path}`)) {
      server.before = () => {};
      action();
    }
  };
}

const cutOff = () => {
  throw new NetworkError('cut off');
};
const isPush = ({ path }: SeenRequest) => path === '/v1/sync/push';
const pushes = () => server.requests.filter(isPush).map(({ body }) => body!.changes);
const pulls = () => server.requests.filter((r) => !isPush(r)).map(({ path }) => path);
const queue = (db: SQLiteDatabase) =>
  db.getAllSync('SELECT op, base_version FROM change_queue ORDER BY position');
const syncState = (db: SQLiteDatabase) =>
  db.getFirstSync<{ cursor: number | null; last_synced_at: number | null }>(
    'SELECT cursor, last_synced_at FROM sync_state',
  )!;
const versionOf = (db: SQLiteDatabase, id: string) =>
  db.getFirstSync<{ version: number }>('SELECT version FROM expense WHERE id = ?', id)?.version;
const countOf = (db: SQLiteDatabase) =>
  db.getFirstSync<{ n: number }>('SELECT COUNT(*) AS n FROM expense')!.n;
const budgets = (db: SQLiteDatabase) =>
  db.getAllSync(
    'SELECT effective_month AS month, amount_minor AS amount, version FROM budget ORDER BY 1',
  );

describe('push', () => {
  test('creates, edits and deletes reach the server and the other phone', async () => {
    const edited = await shared();
    const deleted = await shared();
    updateExpense(a, edited, bus(2));
    deleteExpense(a, deleted);
    const created = createExpense(a, bus(3));
    expect(await sync(a)).toEqual([]);
    expect(queue(a)).toEqual([]);

    await sync(b);
    expect(getExpense(b, edited)).toEqual(bus(2));
    expect(getExpense(b, deleted)).toBeNull();
    expect(getExpense(b, created)).toEqual(bus(3));
  });

  test('AC-EXP-07: a retry after a lost answer leaves one copy everywhere', async () => {
    const id = createExpense(a, bus(1));
    server.after = cutOff;
    await expect(sync(a)).rejects.toThrow(NetworkError);
    expect(queue(a)).toHaveLength(1);

    server.after = () => {};
    expect(await sync(a)).toEqual([]);
    await sync(b);
    const [first, retry] = pushes();
    expect(retry).toEqual(first);
    expect(server.liveExpenses()).toHaveLength(1);
    expect([countOf(a), countOf(b)]).toEqual([1, 1]);
    expect([versionOf(a, id), versionOf(b, id)]).toEqual([1, 1]);
  });

  test('AC-EXP-13: several offline edits are sent as one, with the final state', async () => {
    const id = await shared();
    server.requests.length = 0;
    [2, 3, 4].forEach((amount) => updateExpense(a, id, bus(amount)));
    await sync(a);
    expect(pushes()).toEqual([
      [expect.objectContaining({ op: 'update', baseVersion: 1, recordId: id })],
    ]);
    expect(server.liveExpenses()).toMatchObject([{ amountMinor: 400, version: 2 }]);
  });

  test('the next batch waits for the previous one', async () => {
    Array.from({ length: 101 }, () => createExpense(a, bus(1)));
    server.after = cutOff;
    await expect(sync(a)).rejects.toThrow(NetworkError);
    expect(pushes().map((changes) => changes.length)).toEqual([100]);

    server.after = () => {};
    await sync(a);
    expect(pushes().map((changes) => changes.length)).toEqual([100, 100, 1]);
    expect(server.liveExpenses()).toHaveLength(101);
  });

  test('an edit made while its create is on the way is sent next, in the same pass', async () => {
    const id = createExpense(a, bus(1));
    during('push', () => updateExpense(a, id, bus(2)));
    expect(await sync(a)).toEqual([]);
    expect(pushes().map(([change]) => [change.op, change.baseVersion])).toEqual([
      ['create', null],
      ['update', 1],
    ]);
    expect(getExpense(a, id)).toEqual(bus(2));
    expect(versionOf(a, id)).toBe(2);
  });

  test('if one outcome is missing, none is applied, and the retry gets them all', async () => {
    const ids = [createExpense(a, bus(1)), createExpense(a, bus(2))];
    server.after = (_, answer) => answer.outcomes?.pop();
    await expect(sync(a)).rejects.toThrow('no outcome');
    expect(queue(a)).toHaveLength(2);
    expect(ids.map((id) => versionOf(a, id))).toEqual([null, null]);

    server.after = () => {};
    await sync(a);
    expect(queue(a)).toEqual([]);
    expect(server.liveExpenses()).toHaveLength(2);
  });
});

describe('refused expense changes', () => {
  test('conflict: the server copy replaces mine, and I hear of it once', async () => {
    const id = await shared();
    updateExpense(b, id, bus(5));
    await sync(b);
    [2, 3].forEach((amount) => updateExpense(a, id, bus(amount)));
    expect(await sync(a)).toEqual([
      {
        outcome: 'conflict',
        change: expect.objectContaining({
          recordId: id,
          payload: expect.objectContaining({ amountMinor: 300 }),
        }),
      },
    ]);
    expect(getExpense(a, id)).toEqual(bus(5));
    expect(versionOf(a, id)).toBe(2);
    expect(queue(a)).toEqual([]);
    expect(await sync(a)).toEqual([]);
  });

  test('AC-EXP-13: one conflict, with my last edit, even if I edited again meanwhile', async () => {
    const id = await shared();
    updateExpense(b, id, bus(5));
    await sync(b);
    updateExpense(a, id, bus(2));
    during('push', () => updateExpense(a, id, bus(3)));
    expect(await sync(a)).toEqual([
      {
        outcome: 'conflict',
        change: expect.objectContaining({
          payload: expect.objectContaining({ amountMinor: 300 }),
        }),
      },
    ]);
    expect(getExpense(a, id)).toEqual(bus(5));
  });

  test('conflict: a deleted expense comes back', async () => {
    const id = await shared();
    updateExpense(b, id, bus(5));
    await sync(b);
    deleteExpense(a, id);
    expect(await sync(a)).toMatchObject([{ outcome: 'conflict', change: { op: 'delete' } }]);
    expect(getExpense(a, id)).toEqual(bus(5));
  });

  test('deleted: the expense goes here too', async () => {
    const id = await shared();
    deleteExpense(b, id);
    await sync(b);
    updateExpense(a, id, bus(2));
    expect(await sync(a)).toMatchObject([{ outcome: 'deleted', change: { recordId: id } }]);
    expect(getExpense(a, id)).toBeNull();
  });

  test('AC-EXP-12: a delete of a deleted expense is done, with nothing to report', async () => {
    const id = await shared();
    deleteExpense(b, id);
    await sync(b);
    deleteExpense(a, id);
    expect(await sync(a)).toEqual([]);
    expect(queue(a)).toEqual([]);
  });

  test('AC-EXP-12: nor if I deleted it while my edit was on the way', async () => {
    const id = await shared();
    deleteExpense(b, id);
    await sync(b);
    updateExpense(a, id, bus(2));
    during('push', () => deleteExpense(a, id));
    expect(await sync(a)).toEqual([]);
    expect(getExpense(a, id)).toBeNull();
    expect(queue(a)).toEqual([]);
  });

  test('rejected edit: the server copy comes back', async () => {
    const id = await shared();
    updateExpense(a, id, bus(2, TOO_LATE));
    expect(await sync(a)).toMatchObject([{ outcome: 'rejected', change: { recordId: id } }]);
    expect(getExpense(a, id)).toEqual(bus(1));
  });

  test('rejected create: the expense goes, because the server has no copy', async () => {
    const id = createExpense(a, bus(1, TOO_LATE));
    expect(await sync(a)).toMatchObject([{ outcome: 'rejected', change: { op: 'create' } }]);
    expect(getExpense(a, id)).toBeNull();
  });

  test('rejected edit of an expense the server lost: kept as a new one, to add again', async () => {
    const id = await shared();
    server = createFakeServer();
    updateExpense(a, id, bus(2));
    expect(await sync(a)).toMatchObject([
      { outcome: 'rejected', change: { op: 'create', payload: { amountMinor: 200, note: 'Bus' } } },
    ]);
    expect(getExpense(a, id)).toBeNull();
  });

  test('rejected, but I corrected it meanwhile: the correction is sent, with no report', async () => {
    const id = createExpense(a, bus(1, TOO_LATE));
    during('push', () => updateExpense(a, id, bus(2)));
    expect(await sync(a)).toEqual([]);
    expect(getExpense(a, id)).toEqual(bus(2));
    expect(server.liveExpenses()).toMatchObject([{ id, amountMinor: 200 }]);
  });

  test('rejected, but I deleted it meanwhile: nothing to report', async () => {
    const id = createExpense(a, bus(1, TOO_LATE));
    during('push', () => deleteExpense(a, id));
    expect(await sync(a)).toEqual([]);
    expect(queue(a)).toEqual([]);
  });
});

describe('a refusal is kept until the user has seen it', () => {
  /** Both phones edited the expense, and the server has the other phone's edit. */
  async function staleEdit(): Promise<string> {
    const id = await shared();
    updateExpense(b, id, bus(5));
    await sync(b);
    updateExpense(a, id, bus(2));
    return id;
  }

  test('even if the app stops before it can show it', async () => {
    const id = await staleEdit();
    const stop = () => {
      throw new Error('stopped');
    };
    await expect(syncOnce(a, server.request, stop)).rejects.toThrow('stopped');
    expect(getExpense(a, id)).toEqual(bus(5));
    expect(await sync(a)).toEqual([]);
    expect(getRefusals(a)).toEqual([
      {
        id: expect.any(Number),
        outcome: 'conflict',
        change: {
          changeId: expect.any(String),
          entityType: 'expense',
          op: 'update',
          recordId: id,
          baseVersion: 1,
          payload: {
            amountMinor: 200,
            currency: 'LKR',
            categoryCode: 'TRANSPORT',
            date: '2026-12-24',
            note: 'Bus',
          },
        },
      },
    ]);
  });

  test('but not if its batch was not saved, so the retry can’t report it twice', async () => {
    await staleEdit();
    createExpense(a, bus(3));
    server.after = (_, answer) => answer.outcomes?.pop();
    await expect(sync(a)).rejects.toThrow('no outcome');
    expect(getRefusals(a)).toEqual([]);

    server.after = () => {};
    await sync(a);
    expect(getRefusals(a)).toHaveLength(1);
  });
});

describe('a create that was applied long ago, whose answer was lost', () => {
  let id: string;

  beforeEach(async () => {
    id = createExpense(a, bus(1));
    server.after = cutOff;
    await expect(sync(a)).rejects.toThrow(NetworkError);
    server.after = () => {};
    server.expireKeys();
  });

  test('counts as confirmed', async () => {
    expect(await sync(a)).toEqual([]);
    expect(queue(a)).toEqual([]);
    expect(versionOf(a, id)).toBe(1);
  });

  test('takes the other phone’s edit, even if the cursor is already past it', async () => {
    await sync(b);
    updateExpense(b, id, bus(5));
    await sync(b);
    a.runSync('UPDATE sync_state SET cursor = ?', syncState(b).cursor);
    expect(await sync(a)).toEqual([]);
    expect(getExpense(a, id)).toEqual(bus(5));
    expect(versionOf(a, id)).toBe(2);
  });

  test('my later edit is sent, and conflicts if the other phone was first', async () => {
    await sync(b);
    updateExpense(b, id, bus(5));
    await sync(b);
    updateExpense(a, id, bus(2));
    expect(await sync(a)).toMatchObject([{ outcome: 'conflict', change: { op: 'update' } }]);
    expect(getExpense(a, id)).toEqual(bus(5));
  });

  test('is rejected if the server has no copy, because another account has the ID', async () => {
    server.after = (_, answer) => delete answer.outcomes?.[0].expense;
    during('pull', cutOff);
    const refusals: Refusal[] = [];
    await expect(syncOnce(a, server.request, (r) => refusals.push(...r))).rejects.toThrow();
    expect(refusals).toMatchObject([{ outcome: 'rejected' }]);
    expect(getExpense(a, id)).toBeNull();
  });
});

describe('budgets', () => {
  const set = (db: SQLiteDatabase, month: string, amount: number) =>
    saveBudget(db, 'TRANSPORT', month as never, rupees(amount));

  test('a budget and a cleared budget reach the other phone', async () => {
    set(a, '2026-11', 10);
    await sync(a);
    saveBudget(a, 'TRANSPORT', '2026-12', null);
    await sync(a);
    await sync(b);
    const both = [
      { month: '2026-11', amount: 1000, version: 1 },
      { month: '2026-12', amount: null, version: 2 },
    ];
    expect(budgets(a)).toEqual(both);
    expect(budgets(b)).toEqual(both);
  });

  test.each(['2026-11', '2026-12'])(
    'clearing in %s what the other phone has cleared is done, and I can set it again',
    async (month) => {
      set(a, '2026-11', 10);
      await sync(a);
      await sync(b);
      saveBudget(b, 'TRANSPORT', '2026-11', null);
      await sync(b);
      saveBudget(a, 'TRANSPORT', month as never, null);
      expect(await sync(a)).toEqual([]);
      expect(budgets(a).at(-1)).toEqual({ month, amount: null, version: 2 });

      set(a, month, 30);
      expect(await sync(a)).toEqual([]);
      await sync(b);
      expect(budgets(b)).toEqual(budgets(a));
    },
  );

  test('conflict: every month comes back from the server', async () => {
    set(a, '2026-11', 10);
    await sync(a);
    await sync(b);
    set(b, '2026-12', 20);
    await sync(b);
    set(a, '2026-11', 99);
    set(a, '2026-12', 98);
    expect(await sync(a)).toMatchObject([
      { outcome: 'conflict', change: { payload: { effectiveMonth: '2026-12' } } },
    ]);
    expect(budgets(a)).toEqual(budgets(b));
  });

  test('conflict: shows the server’s budget even if the pull after it fails', async () => {
    set(b, '2026-12', 20);
    await sync(b);
    set(a, '2026-12', 99);
    during('pull', cutOff);
    await expect(sync(a)).rejects.toThrow(NetworkError);
    expect(budgets(a)).toEqual([{ month: '2026-12', amount: 2000, version: 1 }]);
    expect(syncState(a).cursor).toBeNull();
    // Based on that version, so it doesn't conflict again.
    set(a, '2026-12', 30);
    expect(await sync(a)).toEqual([]);
  });

  test('rejected: the server’s months come back, and one still queued stays', async () => {
    set(a, '2026-12', 10);
    await sync(a);
    set(a, '2026-11', 99);
    during('push', () => set(a, '2026-12', 30));
    expect(await sync(a)).toMatchObject([
      { outcome: 'rejected', change: { payload: { effectiveMonth: '2026-11' } } },
    ]);
    expect(budgets(a)).toEqual([{ month: '2026-12', amount: 3000, version: 2 }]);
    expect(queue(a)).toEqual([]);
  });

  test('rejected: a month still queued is shown even if the next push fails', async () => {
    set(a, '2026-12', 10);
    await sync(a);
    set(a, '2026-11', 99);
    during('push', () => {
      set(a, '2026-12', 30);
      server.before = cutOff;
    });
    await expect(sync(a)).rejects.toThrow(NetworkError);
    expect(budgets(a)).toMatchObject([{ month: '2026-12', amount: 3000 }]);
    expect(queue(a)).toEqual([{ op: 'set', base_version: 1 }]);
  });
});

describe('pull', () => {
  test('starts from the beginning, then sends the stored cursor', async () => {
    await shared();
    server.requests.length = 0;
    const phone = newPhone();
    await sync(phone);
    await sync(phone);
    expect(pulls()).toEqual(['/v1/sync/pull', '/v1/sync/pull?cursor=1']);
    phone.closeSync();
  });

  test('reads every page, and after a failure goes on from the last one saved', async () => {
    server = createFakeServer({ pageSize: 2 });
    Array.from({ length: 5 }, () => createExpense(a, bus(1)));
    await sync(a);
    server.requests.length = 0;
    server.before = ({ path }) => {
      if (path.endsWith('cursor=2')) {
        cutOff();
      }
    };
    await expect(sync(b)).rejects.toThrow(NetworkError);
    expect(countOf(b)).toBe(2);
    expect(syncState(b)).toEqual({ cursor: 2, last_synced_at: null });

    server.before = () => {};
    server.requests.length = 0;
    await sync(b);
    expect(pulls()).toEqual(['/v1/sync/pull?cursor=2', '/v1/sync/pull?cursor=4']);
    expect(countOf(b)).toBe(5);
    expect(syncState(b)).toEqual({ cursor: 5, last_synced_at: expect.any(Number) });
  });

  test('a page that can’t be stored leaves neither rows nor cursor', async () => {
    createExpense(a, bus(1));
    createExpense(a, bus(2));
    await sync(a);
    server.after = (_, answer) => {
      if (answer.expenses) {
        answer.expenses[1].amountMinor = 0.5;
      }
    };
    await expect(sync(b)).rejects.toThrow();
    expect(countOf(b)).toBe(0);
    expect(syncState(b).cursor).toBeNull();
  });

  test('leaves an expense I changed meanwhile alone, and the push then settles it', async () => {
    const id = await shared();
    updateExpense(b, id, bus(5));
    await sync(b);
    during('pull', () => updateExpense(a, id, bus(2)));
    expect(await sync(a)).toEqual([]);
    expect(getExpense(a, id)).toEqual(bus(2));
    expect(queue(a)).toEqual([{ op: 'update', base_version: 1 }]);

    expect(await sync(a)).toMatchObject([{ outcome: 'conflict' }]);
    expect(getExpense(a, id)).toEqual(bus(5));
  });

  test('doesn’t bring back an expense I deleted meanwhile', async () => {
    const id = createExpense(a, bus(1));
    during('pull', () => deleteExpense(a, id));
    await sync(a);
    expect(getExpense(a, id)).toBeNull();
  });

  test('leaves only the budget month I changed meanwhile alone', async () => {
    saveBudget(b, 'TRANSPORT', '2026-11', rupees(10));
    await sync(b);
    saveBudget(b, 'TRANSPORT', '2026-12', rupees(20));
    await sync(b);
    during('pull', () => saveBudget(a, 'TRANSPORT', '2026-12', rupees(99)));
    await sync(a);
    expect(budgets(a)).toMatchObject([
      { month: '2026-11', amount: 1000 },
      { month: '2026-12', amount: 9900 },
    ]);
  });
});

describe('a form open during a sync (ADR-002)', () => {
  test('sees another phone’s edit', async () => {
    const id = await shared();
    updateExpense(b, id, bus(5));
    await sync(b);
    await sync(a);
    expect(checkUnchanged(a, id, bus(1))).toBe('changed');
  });

  test('sees another phone’s delete', async () => {
    const id = await shared();
    deleteExpense(b, id);
    await sync(b);
    await sync(a);
    expect(checkUnchanged(a, id, bus(1))).toBe('deleted');
  });

  test('is not disturbed when my own change is confirmed', async () => {
    const id = await shared();
    updateExpense(a, id, bus(2));
    await sync(a);
    expect(versionOf(a, id)).toBe(2);
    expect(checkUnchanged(a, id, bus(2))).toBe('unchanged');
  });
});
