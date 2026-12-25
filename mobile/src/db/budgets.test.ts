import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

import { expenseAmount } from '../domain/money';
import { saveBudget } from './budgets';
import { confirmChange, dropChange, nextBatch, rejectChange } from './changeQueue';
import { migrate } from './migrations';

let db: SQLiteDatabase;

beforeEach(() => {
  db = openDatabaseSync(':memory:');
  migrate(db);
});

afterEach(() => db.closeSync());

const rs = (rupees: number) => expenseAmount(rupees * 100, 'LKR');

function rows() {
  return db.getAllSync(
    'SELECT effective_month, amount_minor, version FROM budget ORDER BY effective_month',
  );
}

function queueLength() {
  return db.getAllSync('SELECT position FROM change_queue').length;
}

/** The version the server gave the category, as if a pull had saved it. */
function addSynced(month: string, version: number) {
  db.runSync(
    `INSERT INTO budget (category_code, effective_month, amount_minor, currency, version)
     VALUES ('TRANSPORT', ?, 10000, 'LKR', ?)`,
    month,
    version,
  );
}

test('a first budget is queued with base version 0', () => {
  saveBudget(db, 'TRANSPORT', '2026-12', rs(500));
  expect(rows()).toEqual([{ effective_month: '2026-12', amount_minor: 50000, version: 0 }]);
  expect(nextBatch(db)).toEqual([
    {
      changeId: expect.any(String),
      entityType: 'budget',
      op: 'set',
      recordId: 'TRANSPORT',
      baseVersion: 0,
      payload: { effectiveMonth: '2026-12', amountMinor: 50000, currency: 'LKR' },
    },
  ]);
});

test('a budget for a new month is based on the category’s latest version', () => {
  addSynced('2026-10', 2);
  addSynced('2026-11', 3);
  saveBudget(db, 'TRANSPORT', '2026-12', rs(500));
  expect(nextBatch(db)).toEqual([expect.objectContaining({ baseVersion: 3 })]);
});

test('a budget that cannot be queued is not saved', () => {
  db.execSync(`CREATE TRIGGER broken BEFORE INSERT ON change_queue
    BEGIN SELECT RAISE(ABORT, 'queue broken'); END`);
  expect(() => saveBudget(db, 'TRANSPORT', '2026-12', rs(500))).toThrow('queue broken');
  expect(rows()).toEqual([]);
});

test('unsent changes for one month merge, and the last can be a clear', () => {
  addSynced('2026-12', 3);
  saveBudget(db, 'TRANSPORT', '2026-12', rs(500));
  saveBudget(db, 'TRANSPORT', '2026-12', rs(600));
  saveBudget(db, 'TRANSPORT', '2026-12', null);
  expect(rows()).toEqual([{ effective_month: '2026-12', amount_minor: null, version: 3 }]);
  expect(queueLength()).toBe(1);
  expect(nextBatch(db)).toEqual([
    expect.objectContaining({
      op: 'clear',
      baseVersion: 3,
      payload: { effectiveMonth: '2026-12' },
    }),
  ]);
});

test('AC-BUD-02: different months never merge, and each waits for the one before', () => {
  saveBudget(db, 'TRANSPORT', '2026-10', rs(100));
  saveBudget(db, 'TRANSPORT', '2026-11', rs(200));
  saveBudget(db, 'TRANSPORT', '2026-12', rs(300));
  saveBudget(db, 'EDUCATION', '2026-12', rs(400));
  // Merges into the last month only.
  saveBudget(db, 'TRANSPORT', '2026-12', rs(350));

  const sent = [];
  for (const version of [1, 2, 3]) {
    const batch = nextBatch(db);
    sent.push(
      batch.map(({ recordId, baseVersion, payload }) => [
        recordId,
        payload!.effectiveMonth,
        payload!.amountMinor,
        baseVersion,
      ]),
    );
    batch.forEach(({ changeId }) => confirmChange(db, changeId, version));
  }
  expect(sent).toEqual([
    [
      ['TRANSPORT', '2026-10', 10000, 0],
      ['EDUCATION', '2026-12', 40000, 0],
    ],
    [['TRANSPORT', '2026-11', 20000, 1]],
    [['TRANSPORT', '2026-12', 35000, 2]],
  ]);
  expect(queueLength()).toBe(0);
  expect(
    db.getAllSync(
      `SELECT effective_month, amount_minor, version FROM budget
       WHERE category_code = 'TRANSPORT' ORDER BY effective_month`,
    ),
  ).toEqual([
    { effective_month: '2026-10', amount_minor: 10000, version: 1 },
    { effective_month: '2026-11', amount_minor: 20000, version: 2 },
    { effective_month: '2026-12', amount_minor: 35000, version: 3 },
  ]);
});

test('a change for the month in flight waits instead of merging', () => {
  saveBudget(db, 'TRANSPORT', '2026-12', rs(100));
  const [first] = nextBatch(db);
  saveBudget(db, 'TRANSPORT', '2026-12', rs(200));
  confirmChange(db, first.changeId, 1);
  expect(nextBatch(db)).toEqual([
    expect.objectContaining({
      baseVersion: 1,
      payload: { effectiveMonth: '2026-12', amountMinor: 20000, currency: 'LKR' },
    }),
  ]);
});

test('AC-BUD-07: dropping a stale change drops the category’s later months and returns them', () => {
  saveBudget(db, 'TRANSPORT', '2026-11', rs(100));
  saveBudget(db, 'TRANSPORT', '2026-12', rs(200));
  const [first] = nextBatch(db);
  const dropped = dropChange(db, first.changeId);
  expect(dropped.map(({ payload }) => payload!.effectiveMonth)).toEqual(['2026-11', '2026-12']);
  expect(queueLength()).toBe(0);
});

test('a month behind a rejected one is still sent, with the version the rejected one had', () => {
  addSynced('2026-11', 3);
  // Set while the phone's clock was fast, then again once it was right.
  saveBudget(db, 'TRANSPORT', '2027-01', rs(100));
  saveBudget(db, 'TRANSPORT', '2026-12', rs(200));
  const [january] = nextBatch(db);
  rejectChange(db, january.changeId);
  expect(nextBatch(db)).toEqual([
    expect.objectContaining({
      baseVersion: 3,
      payload: { effectiveMonth: '2026-12', amountMinor: 20000, currency: 'LKR' },
    }),
  ]);
});
