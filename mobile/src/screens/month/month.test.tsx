import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { SQLiteDatabase } from 'expo-sqlite';
import { AppState } from 'react-native';

import App from '../../../App';
import { ACCOUNT_A, mockFetch, tokensFor } from '../../api/testFixtures';
import { confirmChange, nextBatch } from '../../db/changeQueue';
import { openAccountDatabase } from '../../db/database';
import { createExpense, deleteExpense, updateExpense } from '../../db/expenses';
import { CATEGORIES } from '../../domain/categories';
import type { ExpenseDetails } from '../../domain/expense';
import { session } from '../../session/session';

const BUS: ExpenseDetails = {
  amount: { amountMinor: 50_000, currency: 'LKR' },
  category: 'TRANSPORT',
  date: '2026-12-24',
  note: 'Bus to Kandy',
};
const BUS_LINK = 'Edit Transport Rs 500 on 24 Dec 2026';

const picker = jest.mocked(DateTimePickerAndroid.open);

type AppStateListener = Parameters<typeof AppState.addEventListener>[1];
const appStateListeners = new Set<AppStateListener>();
jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
  appStateListeners.add(listener);
  return { remove: () => appStateListeners.delete(listener) } as never;
});

/** A second connection to the app's database, to set up what is stored. */
let db: SQLiteDatabase;
let server: ReturnType<typeof mockFetch>;

const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.press(button(name));
const expectHeading = async (name: string) =>
  expect(await screen.findByRole('header', { name })).toBeOnTheScreen();
const expectAmount = (name: string, amount: string) =>
  expect(screen.getByLabelText(`${name}, ${amount}`)).toBeOnTheScreen();
const categoryTotals = () =>
  CATEGORIES.flatMap(({ label }) => screen.queryAllByLabelText(new RegExp(`^${label}, Rs `))).map(
    (row) => row.props.accessibilityLabel,
  );
const rows = () =>
  screen.queryAllByRole('button', { name: /^Edit / }).map((row) => row.props.accessibilityLabel);

const expense = (changes: Partial<ExpenseDetails>): ExpenseDetails => ({ ...BUS, ...changes });
const rupees = (amount: number) => ({ amountMinor: amount * 100, currency: 'LKR' }) as const;

/** As if the server had accepted every change. */
function confirmAll() {
  nextBatch(db).forEach(({ changeId }) => confirmChange(db, changeId, 1));
}

async function openAppAt(time: string, month: string) {
  jest.setSystemTime(new Date(time));
  await render(<App />);
  await expectHeading(month);
}

const openApp = () => openAppAt('2026-12-25T06:00:00Z', 'December 2026');

/** Leaves the app and comes back to it at `time`. */
async function returnAt(time: string) {
  jest.setSystemTime(new Date(time));
  await act(() => appStateListeners.forEach((listener) => listener('active')));
}

async function pickDate(date: string) {
  await press(screen.getByLabelText(/^Date, /).props.accessibilityLabel);
  const { onValueChange } = picker.mock.lastCall![0];
  const picked = new Date(`${date}T00:00:00Z`);
  await act(() =>
    onValueChange!({ nativeEvent: { timestamp: picked.getTime(), utcOffset: 0 } }, picked),
  );
}

beforeEach(() => {
  jest.useFakeTimers({ advanceTimers: true });
  server = mockFetch();
  db = openAccountDatabase(ACCOUNT_A);
  db.execSync('DELETE FROM expense; DELETE FROM change_queue;');
  session.signIn(tokensFor(ACCOUNT_A, 'first'));
});

afterEach(async () => {
  await act(() => session.signOut());
  db.closeSync();
  jest.useRealTimers();
});

test('AC-MON-01: opens on the current month in Colombo', async () => {
  // Still 31 December in UTC.
  await openAppAt('2026-12-31T20:00:00Z', 'January 2027');
});

test('AC-MON-02: goes back to any earlier month, and forward only to the current one', async () => {
  createExpense(db, expense({ date: '2025-12-31' }));
  await openAppAt('2027-01-10T06:00:00Z', 'January 2027');
  expect(button('Next month')).toBeDisabled();
  for (let i = 0; i < 13; i++) {
    await press('Previous month');
  }
  await expectHeading('December 2025');
  expect(rows()).toEqual(['Edit Transport Rs 500 on 31 Dec 2025']);
  for (let i = 0; i < 13; i++) {
    expect(button('Next month')).toBeEnabled();
    await press('Next month');
  }
  await expectHeading('January 2027');
  expect(button('Next month')).toBeDisabled();
});

test('AC-MON-03: shows the month’s total, and a total for only the categories with spending', async () => {
  createExpense(db, BUS);
  createExpense(db, expense({ amount: rupees(12_000), date: '2026-12-01' }));
  createExpense(db, expense({ amount: rupees(300), category: 'MEDICINE' }));
  createExpense(db, expense({ amount: rupees(7_000), date: '2026-11-30' }));
  await openApp();
  expectAmount('Total', 'Rs 12,800');
  expect(categoryTotals()).toEqual(['Transport, Rs 12,500', 'Medicine, Rs 300']);
});

test('AC-MON-04: unsynced creates, edits and deletes count in the totals', async () => {
  const edited = createExpense(db, BUS);
  const deleted = createExpense(db, BUS);
  confirmAll();
  updateExpense(db, edited, expense({ amount: rupees(600) }));
  deleteExpense(db, deleted);
  createExpense(db, expense({ amount: rupees(50) }));
  await openApp();
  expectAmount('Total', 'Rs 650');
  expectAmount('Transport', 'Rs 650');
});

test('AC-MON-05: a month with no expenses says so, and has a button to add one', async () => {
  createExpense(db, BUS);
  await openApp();
  expect(screen.queryByText(/^No expenses/)).toBeNull();
  await press('Previous month');
  expect(screen.getByText('No expenses in November 2026')).toBeOnTheScreen();
  expectAmount('Total', 'Rs 0');
  expect(categoryTotals()).toEqual([]);
  await press('Add expense');
  await expectHeading('Add expense');
});

describe('AC-MON-06: midnight in Colombo on the last day of the month', () => {
  beforeEach(() => openAppAt('2026-12-31T18:29:00Z', 'December 2026'));

  test('the current month moves on while the app is open', async () => {
    await act(() => jest.advanceTimersByTime(59_000));
    await expectHeading('December 2026');
    await act(() => jest.advanceTimersByTime(2_000));
    await expectHeading('January 2027');
    expect(button('Next month')).toBeDisabled();
  });

  test('it keeps moving on, month after month', async () => {
    await act(() => jest.advanceTimersByTime(32 * 24 * 60 * 60 * 1000));
    await expectHeading('February 2027');
  });

  test('the current month moves on when I return to the app', async () => {
    await returnAt('2027-01-01T03:00:00Z');
    await expectHeading('January 2027');
  });

  test('an earlier month I am looking at stays, and I can go forward to the new month', async () => {
    await press('Previous month');
    await returnAt('2027-01-01T03:00:00Z');
    await expectHeading('November 2026');
    await press('Next month');
    await press('Next month');
    await expectHeading('January 2027');
  });
});

test('AC-EXP-01: a saved expense appears in the month of its date, without the server', async () => {
  await openApp();
  await press('Add expense');
  await fireEvent.changeText(screen.getByLabelText('Amount (Rs)'), '750');
  await fireEvent.press(screen.getByRole('radio', { name: 'Water' }));
  await pickDate('2026-11-30');
  await press('Save');
  await expectHeading('December 2026');
  expect(rows()).toEqual([]);
  await press('Previous month');
  expect(rows()).toEqual(['Edit Water Rs 750 on 30 Nov 2026']);
  expectAmount('Total', 'Rs 750');
  expect(server.requests()).toEqual([]);
});

test('AC-EXP-08: moving an expense to another month updates both months’ totals', async () => {
  createExpense(db, BUS);
  createExpense(db, expense({ amount: rupees(200) }));
  createExpense(db, expense({ amount: rupees(1_000), date: '2026-11-10' }));
  await openApp();
  expectAmount('Total', 'Rs 700');
  await press(BUS_LINK);
  await pickDate('2026-11-30');
  await press('Save');
  await expectHeading('December 2026');
  expectAmount('Total', 'Rs 200');
  await press('Previous month');
  expectAmount('Total', 'Rs 1,500');
  expectAmount('Transport', 'Rs 1,500');
});

test('lists the newest date first', async () => {
  for (const date of ['2026-12-10', '2026-12-25', '2026-12-01']) {
    createExpense(db, expense({ date }));
  }
  await openApp();
  expect(rows()).toEqual([
    'Edit Transport Rs 500 on 25 Dec 2026',
    'Edit Transport Rs 500 on 10 Dec 2026',
    'Edit Transport Rs 500 on 1 Dec 2026',
  ]);
});

test('only an unsynced expense is marked, on screen and for screen readers', async () => {
  createExpense(db, BUS);
  confirmAll();
  createExpense(db, expense({ category: 'WATER', note: '' }));
  await openApp();
  expect(screen.getAllByText('Not synced')).toHaveLength(1);
  expect(button('Edit Water Rs 500 on 24 Dec 2026')).toHaveAccessibilityValue({
    text: 'Not synced',
  });
  expect(screen.getByText('Bus to Kandy')).toBeOnTheScreen();
  expect(button(BUS_LINK)).toHaveAccessibilityValue({ text: 'Bus to Kandy' });
});
