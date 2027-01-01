import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';
import { Alert } from 'react-native';

import App from '../../App';
import { ApiError } from '../api/http';
import { ACCOUNT_A, ACCOUNT_B, tokensFor } from '../api/testFixtures';
import { saveBudget } from '../db/budgets';
import { openAccountDatabase } from '../db/database';
import { createExpense, deleteExpense, getExpense, updateExpense } from '../db/expenses';
import { migrate } from '../db/migrations';
import { getRefusals } from '../db/refusals';
import type { ExpenseDetails } from '../domain/expense';
import { expenseAmount } from '../domain/money';
import { session } from '../session/session';
import { createFakeServer } from './fakeServer';
import { syncOnce } from './syncOnce';
import { mockConnection, serveFetch } from './testFixtures';

const BUS: ExpenseDetails = {
  amount: { amountMinor: 50_000, currency: 'LKR' },
  category: 'TRANSPORT',
  date: '2026-12-24',
  note: '',
};
const NAME = "'Transport Rs 500 on 24 Dec 2026'";
const CHANGED = `${NAME} was changed on another device. Your change wasn't saved.`;
const DELETED = `${NAME} was deleted on another device.`;
/** The server refuses this date. The phone's clock below is already on it. */
const TOO_LATE = '2027-01-05';

const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

/** A second connection to the app's database. */
let db: SQLiteDatabase;
let otherPhone: SQLiteDatabase;
let server: ReturnType<typeof createFakeServer>;
let connection: ReturnType<typeof mockConnection>;
let auth: ReturnType<typeof serveFetch>;

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
const row = (name: RegExp) => screen.queryByRole('button', { name });
const errors = () => screen.queryAllByRole('alert').map(({ props }) => props.children);
const setOnline = (online: boolean) =>
  act(async () => {
    connection.set(online);
    await jest.advanceTimersByTimeAsync(0);
  });
const syncOther = () => syncOnce(otherPhone, server.request, () => {});

/** An expense that both phones have. */
async function shared(expense = BUS): Promise<string> {
  const id = createExpense(db, expense);
  await syncOnce(db, server.request, () => {});
  await syncOther();
  return id;
}

async function openAppAt(time: string) {
  jest.setSystemTime(new Date(time));
  await render(<App />);
}

beforeEach(() => {
  jest.useFakeTimers({ advanceTimers: true });
  server = createFakeServer();
  auth = serveFetch(server);
  connection = mockConnection();
  db = openAccountDatabase(ACCOUNT_A);
  db.execSync(`DELETE FROM expense; DELETE FROM change_queue; DELETE FROM refusal;
    DELETE FROM budget;    UPDATE sync_state SET cursor = NULL`);
  otherPhone = openDatabaseSync(':memory:');
  migrate(otherPhone);
  session.signIn(tokensFor(ACCOUNT_A, 'first'));
});

afterEach(async () => {
  await act(() => session.signOut());
  db.execSync('DROP TRIGGER IF EXISTS broken');
  db.closeSync();
  otherPhone.closeSync();
  jest.useRealTimers();
});

describe('the month view', () => {
  test('AC-EXP-06: an expense saved offline syncs on reconnect, and its marker clears', async () => {
    await openAppAt('2026-12-25T06:00:00Z');
    await press('Add expense');
    await fireEvent.changeText(screen.getByLabelText('Amount (Rs)'), '750');
    await fireEvent.press(screen.getByRole('radio', { name: 'Water' }));
    await press('Save');
    expect(await screen.findByText('Not synced')).toBeOnTheScreen();
    expect(server.requests).toEqual([]);

    await setOnline(true);
    expect(screen.queryByText('Not synced')).toBeNull();
    expect(row(/^Edit Water Rs 750/)).toBeOnTheScreen();
    expect(server.liveExpenses()).toMatchObject([{ amountMinor: 75_000 }]);
  });

  test('a change made online syncs without waiting for anything else', async () => {
    createExpense(db, BUS);
    await openAppAt('2026-12-25T06:00:00Z');
    await setOnline(true);
    expect(server.liveExpenses()).toHaveLength(1);
    await press(/^Edit Transport/);
    await press('Delete');
    const buttons = alert.mock.lastCall![2]!;
    await act(async () => {
      buttons.find(({ text }) => text === 'Delete')!.onPress!();
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(server.liveExpenses()).toEqual([]);
  });

  test('shows another phone’s expense when it arrives', async () => {
    createExpense(otherPhone, BUS);
    await syncOther();
    await openAppAt('2026-12-25T06:00:00Z');
    expect(row(/^Edit Transport/)).toBeNull();
    await setOnline(true);
    expect(row(/^Edit Transport Rs 500/)).toBeOnTheScreen();
  });
});

test('AC-SET-06: another account signing in after mine expired never gets my changes', async () => {
  createExpense(db, BUS);
  await openAppAt('2026-12-25T06:00:00Z');
  server.before = () => {
    throw new ApiError(401, undefined, []);
  };
  auth.refuseRefresh = true;
  await setOnline(true);
  expect(session.getState().status).toBe('expired');

  server.before = () => {};
  server.requests.length = 0;
  await act(async () => {
    session.signIn(tokensFor(ACCOUNT_B, 'other'));
    await jest.advanceTimersByTimeAsync(0);
  });
  // Only the other account's own first pull.
  expect(server.requests.map(({ path }) => path)).toEqual(['/v1/sync/pull']);
  expect(server.liveExpenses()).toEqual([]);
  expect(row(/^Edit Transport/)).toBeNull();
});

describe('a form open during a sync', () => {
  async function saveAs(amount: string) {
    await fireEvent.changeText(screen.getByLabelText('Amount (Rs)'), amount);
    await press('Save');
  }

  test('E6: another phone’s edit is blamed on the other phone', async () => {
    const id = await shared();
    updateExpense(otherPhone, id, { ...BUS, note: 'theirs' });
    await syncOther();
    await openAppAt('2026-12-25T06:00:00Z');
    await press(/^Edit Transport/);
    await setOnline(true);
    await saveAs('900');
    expect(errors()).toEqual([CHANGED]);
    expect(screen.getByLabelText('Note').props.value).toBe('theirs');
  });

  test('E6: so is a conflict with my own earlier edit', async () => {
    const id = await shared();
    updateExpense(otherPhone, id, { ...BUS, note: 'theirs' });
    await syncOther();
    updateExpense(db, id, { ...BUS, note: 'mine' });
    await openAppAt('2026-12-25T06:00:00Z');
    await press(/^Edit Transport/);
    await setOnline(true);
    await saveAs('900');
    expect(errors()).toEqual([CHANGED]);
  });

  test('E7: another phone’s delete is too', async () => {
    const id = await shared();
    deleteExpense(otherPhone, id);
    await syncOther();
    await openAppAt('2026-12-25T06:00:00Z');
    await press(/^Edit Transport/);
    await setOnline(true);
    await saveAs('900');
    expect(errors()).toEqual([DELETED]);
  });

  test('E16: my own edit that the server rejected is not', async () => {
    const id = await shared();
    updateExpense(db, id, { ...BUS, date: TOO_LATE });
    await openAppAt('2027-01-05T06:00:00Z');
    await press(/^Edit Transport/);
    await setOnline(true);
    await saveAs('900');
    expect(errors()).toEqual([
      "Couldn't sync 'Transport Rs 500 on 5 Jan 2027'. It has been restored from the server.",
    ]);
    expect(getExpense(db, id)).toEqual(BUS);
    // Saving again starts from the server's copy, so it is accepted.
    await saveAs('900');
    expect(getExpense(db, id)?.amount.amountMinor).toBe(90_000);
  });

  test('E16: tapping Save without an edit says so too, and then closes the form', async () => {
    const id = await shared();
    updateExpense(db, id, { ...BUS, date: TOO_LATE });
    await openAppAt('2027-01-05T06:00:00Z');
    await press(/^Edit Transport/);
    await setOnline(true);
    await press('Save');
    expect(errors()).toEqual([
      "Couldn't sync 'Transport Rs 500 on 5 Jan 2027'. It has been restored from the server.",
    ]);
    await press('Save');
    expect(await screen.findByRole('header', { name: 'January 2027' })).toBeOnTheScreen();
    expect(getExpense(db, id)).toEqual(BUS);
  });

  test('E6: tapping Save without an edit closes the form if another phone changed it', async () => {
    const id = await shared();
    updateExpense(otherPhone, id, { ...BUS, note: 'theirs' });
    await syncOther();
    await openAppAt('2026-12-25T06:00:00Z');
    await press(/^Edit Transport/);
    await setOnline(true);
    await press('Save');
    expect(await screen.findByRole('header', { name: 'December 2026' })).toBeOnTheScreen();
    expect(getExpense(db, id)?.note).toBe('theirs');
  });

  test('E16: deleting it says so too, and keeps the server’s copy', async () => {
    const id = await shared();
    updateExpense(db, id, { ...BUS, date: TOO_LATE });
    await openAppAt('2027-01-05T06:00:00Z');
    await press(/^Edit Transport/);
    await press('Delete');
    await setOnline(true);
    const buttons = alert.mock.lastCall![2]!;
    await act(async () => buttons.find(({ text }) => text === 'Delete')!.onPress!());
    expect(errors()).toEqual([
      "Couldn't sync 'Transport Rs 500 on 5 Jan 2027'. It has been restored from the server.",
    ]);
    expect(getExpense(db, id)).toEqual(BUS);
  });

  test('E16: nor is my own new expense that the server rejected', async () => {
    createExpense(db, { ...BUS, date: TOO_LATE });
    await openAppAt('2027-01-05T06:00:00Z');
    await press(/^Edit Transport/);
    await setOnline(true);
    await saveAs('900');
    expect(errors()).toEqual(["Couldn't sync 'Transport Rs 500 on 5 Jan 2027'."]);
    // The refusal holds the only copy, so the month view still offers to add it again.
    expect(getRefusals(db)).toMatchObject([{ change: { op: 'create' } }]);
  });

  test('AC-EXP-13: what the form has told me is not repeated on the month view', async () => {
    const id = await shared();
    updateExpense(otherPhone, id, { ...BUS, note: 'theirs' });
    await syncOther();
    updateExpense(db, id, { ...BUS, note: 'mine' });
    await openAppAt('2026-12-25T06:00:00Z');
    await press(/^Edit Transport/);
    await setOnline(true);
    await saveAs('900');
    expect(errors()).toEqual([CHANGED]);
    await saveAs('900');
    expect(await screen.findByRole('header', { name: 'December 2026' })).toBeOnTheScreen();
    expect(screen.queryByText(CHANGED)).toBeNull();
    expect(getRefusals(db)).toEqual([]);
  });

  test('AC-EXP-11: nor is a delete on another phone that the form has told me of', async () => {
    const id = await shared();
    deleteExpense(otherPhone, id);
    await syncOther();
    updateExpense(db, id, { ...BUS, note: 'mine' });
    await openAppAt('2026-12-25T06:00:00Z');
    await press(/^Edit Transport/);
    await setOnline(true);
    expect(getRefusals(db)).toHaveLength(1);
    await saveAs('900');
    expect(errors()).toEqual([DELETED]);
    expect(getRefusals(db)).toEqual([]);
  });

  test('a notice from before the form was opened stays', async () => {
    const id = await shared();
    updateExpense(otherPhone, id, { ...BUS, note: 'theirs' });
    await syncOther();
    updateExpense(db, id, { ...BUS, note: 'mine' });
    await openAppAt('2026-12-25T06:00:00Z');
    await setOnline(true);
    expect(getRefusals(db)).toHaveLength(1);

    await press(/^Edit Transport/);
    updateExpense(otherPhone, id, { ...BUS, note: 'theirs again' });
    await syncOther();
    await setOnline(false);
    await setOnline(true);
    await saveAs('900');
    expect(errors()).toEqual([CHANGED]);
    expect(getRefusals(db)).toHaveLength(1);
  });

  test('AC-EXP-12: nor is a delete on another phone, if I then delete it here too', async () => {
    const id = await shared();
    deleteExpense(otherPhone, id);
    await syncOther();
    updateExpense(db, id, { ...BUS, note: 'mine' });
    await openAppAt('2026-12-25T06:00:00Z');
    await press(/^Edit Transport/);
    await press('Delete');
    await setOnline(true);
    const buttons = alert.mock.lastCall![2]!;
    await act(async () => buttons.find(({ text }) => text === 'Delete')!.onPress!());
    expect(await screen.findByRole('header', { name: 'December 2026' })).toBeOnTheScreen();
    expect(screen.queryByText(DELETED)).toBeNull();
  });
});

describe('notices on the month view', () => {
  const rupees = (amount: number) => expenseAmount(amount * 100, 'LKR');
  const noNotice = () => expect(row(/^(Keep this version|OK|Discard)$/)).toBeNull();
  const field = (label: string) => screen.getByLabelText(label).props.value;

  /** The other phone's edit of a shared expense reaches the server first. */
  async function editedElsewhere(): Promise<string> {
    const id = await shared();
    updateExpense(otherPhone, id, { ...BUS, amount: rupees(700) });
    await syncOther();
    return id;
  }

  async function syncFromStart(time = '2026-12-25T06:00:00Z') {
    await openAppAt(time);
    noNotice();
    await setOnline(true);
  }

  test('AC-EXP-10: a stale edit shows the server copy, and Edit again starts from it', async () => {
    const id = await editedElsewhere();
    updateExpense(db, id, { ...BUS, amount: rupees(900) });
    await syncFromStart();
    expect(
      screen.getByText(
        "'Transport Rs 900 on 24 Dec 2026' was changed on another device. Your change wasn't saved.",
      ),
    ).toBeOnTheScreen();
    expect(row(/^Edit Transport Rs 700/)).toBeOnTheScreen();

    expect(screen.getByText('Now: Rs 700')).toBeOnTheScreen();
    expect(row(/^Keep this version$/)).toBeOnTheScreen();

    await press('Edit again');
    expect(await screen.findByRole('header', { name: 'Edit expense' })).toBeOnTheScreen();
    expect(field('Amount (Rs)')).toBe('700');
    await fireEvent.changeText(screen.getByLabelText('Amount (Rs)'), '900');
    await press('Save');
    await setOnline(true);
    expect(server.liveExpenses()).toMatchObject([{ amountMinor: 90_000, version: 3 }]);
    noNotice();
  });

  test('saving again from the list, without Edit again, closes the notice', async () => {
    const id = await editedElsewhere();
    updateExpense(db, id, { ...BUS, amount: rupees(900) });
    await syncFromStart();
    await press(/^Edit Transport Rs 700/);
    await fireEvent.changeText(screen.getByLabelText('Amount (Rs)'), '900');
    await press('Save');
    expect(await screen.findByRole('header', { name: 'December 2026' })).toBeOnTheScreen();
    expect(row(/^Edit Transport Rs 900/)).toBeOnTheScreen();
    noNotice();
  });

  test('AC-EXP-10: a stale delete brings the expense back, named as it is now', async () => {
    const id = await editedElsewhere();
    deleteExpense(db, id);
    await syncFromStart();
    expect(
      screen.getByText(
        "'Transport Rs 700 on 24 Dec 2026' was changed on another device. Your change wasn't saved.",
      ),
    ).toBeOnTheScreen();
    expect(row(/^Edit Transport Rs 700/)).toBeOnTheScreen();
    await press('Edit again');
    expect(await screen.findByRole('header', { name: 'Edit expense' })).toBeOnTheScreen();
    expect(field('Amount (Rs)')).toBe('700');
  });

  test('AC-EXP-11: an edit of an expense deleted elsewhere', async () => {
    const id = await shared();
    deleteExpense(otherPhone, id);
    await syncOther();
    updateExpense(db, id, { ...BUS, note: 'mine' });
    await syncFromStart();
    expect(screen.getByText(DELETED)).toBeOnTheScreen();
    expect(row(/^OK$/)).toBeOnTheScreen();
    expect(row(/^Edit Transport/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit again' })).toBeNull();
  });

  test('AC-EXP-12: a delete of an expense deleted elsewhere shows nothing', async () => {
    const id = await shared();
    deleteExpense(otherPhone, id);
    await syncOther();
    deleteExpense(db, id);
    await syncFromStart();
    expect(db.getAllSync('SELECT * FROM change_queue')).toEqual([]);
    noNotice();
  });

  test('E16: a rejected edit is restored from the server', async () => {
    const id = await shared();
    updateExpense(db, id, { ...BUS, date: TOO_LATE });
    await syncFromStart('2027-01-05T06:00:00Z');
    expect(
      screen.getByText(
        "Couldn't sync 'Transport Rs 500 on 5 Jan 2027'. It has been restored from the server.",
      ),
    ).toBeOnTheScreen();
    await press('Edit again');
    expect(await screen.findByRole('button', { name: 'Date, 24 Dec 2026' })).toBeOnTheScreen();
  });

  test('E16: Edit again on a rejected new expense keeps everything I entered', async () => {
    createExpense(db, { ...BUS, date: TOO_LATE, note: 'Bus to Kandy' });
    await syncFromStart('2027-01-05T06:00:00Z');
    expect(screen.getByText("Couldn't sync 'Transport Rs 500 on 5 Jan 2027'.")).toBeOnTheScreen();
    const discard = screen.getByRole('button', { name: 'Discard' });
    await press('Edit again');
    // A second tap that lands on it while the form opens.
    await fireEvent.press(discard);
    expect(await screen.findByRole('header', { name: 'Add expense' })).toBeOnTheScreen();
    expect(field('Amount (Rs)')).toBe('500');
    expect(field('Note')).toBe('Bus to Kandy');
    expect(screen.getByRole('radio', { name: 'Transport' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Date, 5 Jan 2027' })).toBeOnTheScreen();
    // The refusal holds the only copy, so it stays until the expense is saved again.
    expect(getRefusals(db)).toHaveLength(1);

    await setOnline(false);
    await press('Save');
    expect(await screen.findByText('Not synced')).toBeOnTheScreen();
    expect(getRefusals(db)).toEqual([]);
    noNotice();
  });

  describe('AC-BUD-07: budgets', () => {
    const budgets = (phone: SQLiteDatabase) =>
      phone.getAllSync(
        'SELECT effective_month AS month, amount_minor AS amount, version FROM budget',
      );

    test('sync on reconnect, once even if the answer is lost', async () => {
      saveBudget(db, 'TRANSPORT', '2026-12', rupees(1000));
      server.after = ({ path }) => {
        if (path === '/v1/sync/push') {
          server.after = () => {};
          throw new Error('cut off');
        }
      };
      await syncFromStart();
      expect(db.getAllSync('SELECT * FROM change_queue')).toHaveLength(1);
      await act(() => jest.advanceTimersByTimeAsync(5_000));
      expect(db.getAllSync('SELECT * FROM change_queue')).toEqual([]);
      await syncOther();
      expect(budgets(otherPhone)).toEqual([{ month: '2026-12', amount: 100_000, version: 1 }]);
      noNotice();
    });

    test('a stale edit is rejected, and the server value is back', async () => {
      saveBudget(otherPhone, 'TRANSPORT', '2026-12', rupees(2000));
      await syncOther();
      saveBudget(db, 'TRANSPORT', '2026-12', rupees(1000));
      await syncFromStart();
      expect(
        screen.getByText('Budget for Transport was changed on another device'),
      ).toBeOnTheScreen();
      expect(budgets(db)).toEqual([{ month: '2026-12', amount: 200_000, version: 1 }]);
      expect(screen.queryByRole('button', { name: 'Edit again' })).toBeNull();
    });
  });

  describe('until I have seen them', () => {
    const WATER =
      "'Water Rs 900 on 24 Dec 2026' was changed on another device. Your change wasn't saved.";

    /** Transport is refused first, then Water. */
    async function twoNotices() {
      const bus = await shared();
      const water = await shared({ ...BUS, category: 'WATER' });
      updateExpense(otherPhone, bus, { ...BUS, amount: rupees(700) });
      updateExpense(otherPhone, water, { ...BUS, category: 'WATER', amount: rupees(700) });
      await syncOther();
      updateExpense(db, bus, { ...BUS, note: 'mine' });
      updateExpense(db, water, { ...BUS, category: 'WATER', amount: rupees(900) });
      await syncFromStart();
    }

    test('one at a time, oldest first, and still after a restart', async () => {
      await twoNotices();
      expect(screen.getByText(CHANGED)).toBeOnTheScreen();
      expect(screen.queryByText(WATER)).toBeNull();

      await screen.unmount();
      await openAppAt('2026-12-25T07:00:00Z');
      expect(screen.getByText(CHANGED)).toBeOnTheScreen();
      await press('Keep this version');
      // The second tap of a double tap is not for the next notice.
      await press('Keep this version');
      expect(screen.queryByText(CHANGED)).toBeNull();
      expect(screen.getByText(WATER)).toBeOnTheScreen();
      await act(() => jest.advanceTimersByTimeAsync(500));
      await press('Keep this version');
      noNotice();

      await screen.unmount();
      await openAppAt('2026-12-25T08:00:00Z');
      noNotice();
    });

    test('with the storage full, the notice stays and Edit again still works', async () => {
      await twoNotices();
      db.execSync(`CREATE TRIGGER broken BEFORE DELETE ON refusal
        BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
      await press('Keep this version');
      expect(screen.getByText(CHANGED)).toBeOnTheScreen();
      expect(errors()).toEqual(['Something went wrong. Please try again']);
      await press('Edit again');
      expect(await screen.findByRole('header', { name: 'Edit expense' })).toBeOnTheScreen();
    });

    test('a double tap on Edit again keeps the next one', async () => {
      await twoNotices();
      const editAgain = screen.getByRole('button', { name: 'Edit again' });
      await fireEvent.press(editAgain);
      await fireEvent.press(editAgain);
      expect(await screen.findByRole('radio', { name: 'Transport' })).toBeChecked();
      expect(getRefusals(db)).toMatchObject([{ change: { payload: { categoryCode: 'WATER' } } }]);
    });
  });
});
