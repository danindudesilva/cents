import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';
import { Alert } from 'react-native';

import App from '../../App';
import { ApiError } from '../api/http';
import { ACCOUNT_A, ACCOUNT_B, tokensFor } from '../api/testFixtures';
import { openAccountDatabase } from '../db/database';
import { createExpense, deleteExpense, getExpense, updateExpense } from '../db/expenses';
import { migrate } from '../db/migrations';
import type { ExpenseDetails } from '../domain/expense';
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
    UPDATE sync_state SET cursor = NULL`);
  otherPhone = openDatabaseSync(':memory:');
  migrate(otherPhone);
  session.signIn(tokensFor(ACCOUNT_A, 'first'));
});

afterEach(async () => {
  await act(() => session.signOut());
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
  /** An expense that both phones have, open in the form, offline. */
  async function openForm(): Promise<string> {
    const id = createExpense(db, BUS);
    await syncOnce(db, server.request, () => {});
    await syncOther();
    return id;
  }

  async function saveAs(amount: string) {
    await fireEvent.changeText(screen.getByLabelText('Amount (Rs)'), amount);
    await press('Save');
  }

  test('E6: another phone’s edit is blamed on the other phone', async () => {
    const id = await openForm();
    updateExpense(otherPhone, id, { ...BUS, note: 'theirs' });
    await syncOther();
    await openAppAt('2026-12-25T06:00:00Z');
    await press(/^Edit Transport/);
    await setOnline(true);
    await saveAs('900');
    expect(errors()).toEqual([`${NAME} was changed on another device. Your change wasn't saved.`]);
    expect(screen.getByLabelText('Note').props.value).toBe('theirs');
  });

  test('E6: so is a conflict with my own earlier edit', async () => {
    const id = await openForm();
    updateExpense(otherPhone, id, { ...BUS, note: 'theirs' });
    await syncOther();
    updateExpense(db, id, { ...BUS, note: 'mine' });
    await openAppAt('2026-12-25T06:00:00Z');
    await press(/^Edit Transport/);
    await setOnline(true);
    await saveAs('900');
    expect(errors()).toEqual([`${NAME} was changed on another device. Your change wasn't saved.`]);
  });

  test('E7: another phone’s delete is too', async () => {
    const id = await openForm();
    deleteExpense(otherPhone, id);
    await syncOther();
    await openAppAt('2026-12-25T06:00:00Z');
    await press(/^Edit Transport/);
    await setOnline(true);
    await saveAs('900');
    expect(errors()).toEqual([`${NAME} was deleted on another device.`]);
  });

  test('E16: my own edit that the server rejected is not', async () => {
    const id = await openForm();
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
    const id = await openForm();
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
    const id = await openForm();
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
    const id = await openForm();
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
  });
});
