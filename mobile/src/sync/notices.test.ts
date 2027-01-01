import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

import type { NewChange } from '../db/changeQueue';
import { deleteExpense, storeExpenseCopy, updateExpense } from '../db/expenses';
import type { ExpenseDetails } from '../domain/expense';
import { migrate } from '../db/migrations';
import { getRefusals, type Refusal, removeRefusal, saveRefusal } from '../db/refusals';
import { nextNotice } from './notices';

const ID = '11111111-1111-4111-8111-111111111111';
/** What the user saved. */
const MINE = {
  amountMinor: 50_000,
  currency: 'LKR',
  categoryCode: 'TRANSPORT',
  date: '2026-12-24',
  note: 'Bus',
};
const DRAFT = {
  amount: { amountMinor: 50_000, currency: 'LKR' },
  category: 'TRANSPORT',
  date: '2026-12-24',
  note: 'Bus',
};
const NAME = "'Transport Rs 500 on 24 Dec 2026'";

let db: SQLiteDatabase;

beforeEach(() => {
  db = openDatabaseSync(':memory:');
  migrate(db);
});

afterEach(() => db.closeSync());

/** The server's copy, for Rs 700, as sync has stored it. */
const restore = () =>
  storeExpenseCopy(db, { ...MINE, id: ID, amountMinor: 70_000, version: 2, deleted: false });

function refuse(outcome: Refusal['outcome'], change: Partial<NewChange>) {
  saveRefusal(db, {
    outcome,
    change: {
      changeId: 'change',
      entityType: 'expense',
      op: 'update',
      recordId: ID,
      baseVersion: 1,
      payload: MINE,
      ...change,
    },
  });
}

/** The next notice, without its ID. */
function notice() {
  const next = nextNotice(db);
  return next && { text: next.text, editAgain: next.editAgain };
}

test('no refusals, no notice', () => {
  expect(nextNotice(db)).toBeNull();
});

describe('an expense', () => {
  const editAgain = { expenseId: ID };

  test('E6: changed elsewhere', () => {
    restore();
    refuse('conflict', {});
    const text = `${NAME} was changed on another device. Your change wasn't saved.`;
    expect(notice()).toEqual({ text, editAgain });
  });

  test('E6: a delete has no details, so it is named by the copy that came back', () => {
    restore();
    refuse('conflict', { op: 'delete', payload: null });
    const text =
      "'Transport Rs 700 on 24 Dec 2026' was changed on another device. Your change wasn't saved.";
    expect(notice()).toEqual({ text, editAgain });
  });

  test('a refused delete has nothing to tell once the expense is gone, and hides no other', () => {
    refuse('conflict', { op: 'delete', payload: null });
    expect(notice()).toBeNull();
    refuse('deleted', {});
    expect(notice()).toMatchObject({ text: `${NAME} was deleted on another device.` });
  });

  test('E6: no Edit again if it was deleted after the conflict', () => {
    refuse('conflict', {});
    expect(notice()).toMatchObject({ editAgain: undefined });
  });

  test('E7: deleted elsewhere', () => {
    refuse('deleted', {});
    const text = `${NAME} was deleted on another device.`;
    expect(notice()).toEqual({ text, editAgain: undefined });
  });

  test('E16: rejected, with the server’s copy back', () => {
    restore();
    refuse('rejected', {});
    const text = `Couldn't sync ${NAME}. It has been restored from the server.`;
    expect(notice()).toEqual({ text, editAgain });
  });

  test('E16: a rejected delete is named by the copy that came back', () => {
    restore();
    refuse('rejected', { op: 'delete', payload: null });
    const text =
      "Couldn't sync 'Transport Rs 700 on 24 Dec 2026'. It has been restored from the server.";
    expect(notice()).toEqual({ text, editAgain });
  });

  test('E16: a rejected edit of an expense deleted since can’t bring it back', () => {
    refuse('rejected', {});
    expect(notice()).toEqual({ text: `Couldn't sync ${NAME}.`, editAgain: undefined });
  });

  test('E16: a rejected new expense can be added again as I entered it', () => {
    refuse('rejected', { op: 'create', baseVersion: null });
    expect(notice()).toEqual({
      text: `Couldn't sync ${NAME}.`,
      editAgain: { draft: DRAFT, refusalId: nextNotice(db)!.id },
    });
  });
});

test.each([
  ['edit', () => updateExpense(db, ID, DRAFT as ExpenseDetails)],
  ['delete', () => deleteExpense(db, ID)],
])('a new %s of the expense replaces its notices, but not others', (_, change) => {
  restore();
  refuse('conflict', {});
  refuse('deleted', { recordId: 'other', payload: { ...MINE, categoryCode: 'WATER' } });
  change();
  expect(getRefusals(db)).toMatchObject([{ change: { recordId: 'other' } }]);
});

describe('what it says and offers besides', () => {
  const extras = () => {
    const { now, closeLabel } = nextNotice(db)!;
    return { now, closeLabel };
  };

  test.each(['conflict', 'rejected'] as const)('%s: what is different now', (outcome) => {
    restore();
    refuse(outcome, {});
    expect(extras()).toEqual({ now: 'Now: Rs 700', closeLabel: 'Keep this version' });
  });

  test('nothing is different if both made the same edit', () => {
    restore();
    refuse('conflict', { payload: { ...MINE, amountMinor: 70_000 } });
    expect(extras().now).toBe('It already matches your change.');
  });

  test('a refused delete is already named by the current version', () => {
    restore();
    refuse('conflict', { op: 'delete', payload: null });
    expect(extras()).toEqual({ now: undefined, closeLabel: 'Keep this version' });
  });

  test('closing the notice of a rejected new expense discards it', () => {
    refuse('rejected', { op: 'create' });
    expect(extras()).toEqual({ now: undefined, closeLabel: 'Discard' });
  });

  test.each(['conflict', 'deleted', 'rejected'] as const)('%s, and gone: only OK', (outcome) => {
    refuse(outcome, {});
    expect(extras()).toEqual({ now: undefined, closeLabel: 'OK' });
  });
});

describe('a budget, without the month or amount, which may not be the last one I set', () => {
  const budget = {
    entityType: 'budget',
    op: 'set',
    recordId: 'FOOD_GROCERIES',
    payload: { effectiveMonth: '2026-12', amountMinor: 50_000, currency: 'LKR' },
  } as const;

  test.each([
    ['E8', 'conflict', 'Budget for Food & Groceries was changed on another device'],
    [
      'E16',
      'rejected',
      "Couldn't sync 'Budget for Food & Groceries'. It has been restored from the server.",
    ],
  ] as const)('%s: %s', (_, outcome, text) => {
    refuse(outcome, budget);
    expect(notice()).toEqual({ text, editAgain: undefined });
  });
});

test('removing a refusal shows the next one', () => {
  refuse('deleted', {});
  refuse('deleted', { payload: { ...MINE, amountMinor: 60_000 } });
  expect(nextNotice(db)!.text).toContain('Rs 500');
  removeRefusal(db, nextNotice(db)!.id);
  expect(nextNotice(db)!.text).toContain('Rs 600');
  removeRefusal(db, nextNotice(db)!.id);
  expect(nextNotice(db)).toBeNull();
});
