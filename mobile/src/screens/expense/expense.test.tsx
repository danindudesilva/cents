import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { SQLiteDatabase } from 'expo-sqlite';
import { Alert, AppState, DeviceEventEmitter, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import App from '../../../App';
import { ACCOUNT_A, mockFetch, tokensFor } from '../../api/testFixtures';
import { confirmChange, nextBatch } from '../../db/changeQueue';
import { openAccountDatabase } from '../../db/database';
import { createExpense, getExpense, updateExpense } from '../../db/expenses';
import type { ExpenseDetails } from '../../domain/expense';
import { session } from '../../session/session';

const AMOUNT_ERROR = 'Enter a whole amount between Rs 1 and Rs 10,000,000';
const DATE_ERROR = "Date can't be in the future";
const CATEGORY_ERROR = 'Choose a category';
const CHANGED =
  "'Transport Rs 500 on 24 Dec 2026' was changed on another device. Your change wasn't saved.";
const DELETED = "'Transport Rs 500 on 24 Dec 2026' was deleted on another device.";

const BUS: ExpenseDetails = {
  amount: { amountMinor: 50_000, currency: 'LKR' },
  category: 'TRANSPORT',
  date: '2026-12-24',
  note: 'Bus to Kandy',
};
const BUS_LINK = 'Edit Transport Rs 500 on 24 Dec 2026';

const picker = jest.mocked(DateTimePickerAndroid.open);
const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

type AppStateListener = Parameters<typeof AppState.addEventListener>[1];
const appStateListeners = new Set<AppStateListener>();
jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
  appStateListeners.add(listener);
  return { remove: () => appStateListeners.delete(listener) } as never;
});

/** A second connection to the app's database, to set up and check what is stored. */
let db: SQLiteDatabase;
let server: ReturnType<typeof mockFetch>;

const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.press(button(name));
const choose = (name: string) => fireEvent.press(screen.getByRole('radio', { name }));
const type = (label: string, text: string) =>
  fireEvent.changeText(screen.getByLabelText(label), text);
const expectHeading = async (name: string) =>
  expect(await screen.findByRole('header', { name })).toBeOnTheScreen();
const errors = () => screen.queryAllByRole('alert').map(({ props }) => props.children);

/** Opens the date picker, and picks the date as Android reports it. */
async function pickDate(date: string) {
  await press(screen.getByLabelText(/^Date, /).props.accessibilityLabel);
  const { onValueChange } = picker.mock.lastCall![0];
  const picked = new Date(`${date}T00:00:00Z`);
  await act(() =>
    onValueChange!({ nativeEvent: { timestamp: picked.getTime(), utcOffset: 0 } }, picked),
  );
}

const stored = () =>
  db
    .getAllSync<{ id: string }>('SELECT id FROM expense ORDER BY rowid')
    .map(({ id }) => getExpense(db, id));
const queue = () =>
  db.getAllSync<{ op: string }>('SELECT op FROM change_queue ORDER BY position').map((c) => c.op);

/** An expense the server already has. */
function addSynced(expense = BUS): string {
  const id = createExpense(db, expense);
  confirmChange(db, nextBatch(db)[0].changeId, 1);
  return id;
}

function breakQueue() {
  db.execSync(`CREATE TRIGGER broken BEFORE INSERT ON change_queue
    BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
}

async function openApp() {
  await render(<App />);
  await expectHeading('December 2026');
}

async function openAdd() {
  await openApp();
  await press('Add expense');
  await expectHeading('Add expense');
}

async function openEdit(link = BUS_LINK) {
  await openApp();
  await press(link);
  await expectHeading('Edit expense');
}

/** Leaves the app and comes back to it at `time`. */
async function returnAt(time: string) {
  jest.setSystemTime(new Date(time));
  await act(() => appStateListeners.forEach((listener) => listener('active')));
}

async function answerDelete(answer: 'Cancel' | 'Delete') {
  const buttons = alert.mock.lastCall![2]!;
  await act(() => buttons.find(({ text }) => text === answer)!.onPress?.());
}

beforeEach(() => {
  // Still 24 December in UTC, but the 25th in Colombo.
  jest.useFakeTimers({ now: new Date('2026-12-24T20:00:00Z'), advanceTimers: true });
  jest.clearAllMocks();
  server = mockFetch();
  db = openAccountDatabase(ACCOUNT_A);
  db.execSync('DELETE FROM expense; DELETE FROM change_queue;');
  session.signIn(tokensFor(ACCOUNT_A, 'first'));
});

afterEach(async () => {
  await act(() => session.signOut());
  db.execSync('DROP TRIGGER IF EXISTS broken');
  db.closeSync();
  jest.useRealTimers();
});

describe('Add expense', () => {
  beforeEach(openAdd);

  test('AC-EXP-01: saves the expense and its queue entry, and lists it, without the server', async () => {
    await type('Amount (Rs)', '12500');
    await choose('Food & Groceries');
    await type('Note', 'Lunch');
    await press('Save');
    await expectHeading('December 2026');
    expect(button('Edit Food & Groceries Rs 12,500 on 25 Dec 2026')).toBeOnTheScreen();
    expect(stored()).toEqual([
      {
        amount: { amountMinor: 1_250_000, currency: 'LKR' },
        category: 'FOOD_GROCERIES',
        date: '2026-12-25',
        note: 'Lunch',
      },
    ]);
    expect(queue()).toEqual(['create']);
    expect(server.requests()).toEqual([]);
  });

  test.each(['', '0', '-5', '12.50', '10000001'])(
    'AC-EXP-02: amount "%s" is refused',
    async (amount) => {
      await choose('Transport');
      await type('Amount (Rs)', amount);
      await press('Save');
      expect(errors()).toEqual([AMOUNT_ERROR]);
      expect(stored()).toEqual([]);
      expect(queue()).toEqual([]);
    },
  );

  test('AC-EXP-03: a future date is refused', async () => {
    await type('Amount (Rs)', '500');
    await choose('Transport');
    await pickDate('2026-12-26');
    await press('Save');
    expect(errors()).toEqual([DATE_ERROR]);
    expect(stored()).toEqual([]);
  });

  test('AC-EXP-03: a date stops being in the future at midnight in Colombo', async () => {
    await type('Amount (Rs)', '500');
    await choose('Transport');
    await pickDate('2026-12-26');
    jest.setSystemTime(new Date('2026-12-25T18:30:00Z'));
    await press('Save');
    await expectHeading('December 2026');
    expect(stored()).toMatchObject([{ date: '2026-12-26' }]);
  });

  test('AC-EXP-04: a category is required', async () => {
    await type('Amount (Rs)', '500');
    await press('Save');
    expect(errors()).toEqual([CATEGORY_ERROR]);
    expect(stored()).toEqual([]);
  });

  test('AC-EXP-05: the note stops at 200 characters and the counter shows it', async () => {
    // Android enforces maxLength, so here we can only check that it is set.
    expect(screen.getByLabelText('Note').props.maxLength).toBe(200);
    expect(screen.getByText('0/200')).toBeOnTheScreen();
    await type('Note', 'x'.repeat(200));
    expect(screen.getByText('200/200')).toBeOnTheScreen();
  });

  test.each([
    ['  Bus to Kandy  ', 'Bus to Kandy'],
    ['   ', ''],
  ])('AC-EXP-05: the note "%s" is saved as "%s"', async (note, saved) => {
    await type('Amount (Rs)', '500');
    await choose('Transport');
    await type('Note', note);
    await press('Save');
    await expectHeading('December 2026');
    expect(stored()).toMatchObject([{ note: saved }]);
  });

  test('the date starts as today in Colombo, and Yesterday takes one tap', async () => {
    expect(screen.getByRole('radio', { name: 'Today' })).toBeChecked();
    expect(button('Date, 25 Dec 2026')).toBeOnTheScreen();
    await choose('Yesterday');
    expect(screen.getByRole('radio', { name: 'Yesterday' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Today' })).not.toBeChecked();
    expect(button('Date, 24 Dec 2026')).toBeOnTheScreen();
  });

  describe('left open past midnight in Colombo', () => {
    const NEXT_MORNING = '2026-12-26T02:30:00Z';

    test('Today and Yesterday pick the new dates', async () => {
      await type('Amount (Rs)', '500');
      jest.setSystemTime(new Date(NEXT_MORNING));
      await choose('Today');
      expect(button('Date, 26 Dec 2026')).toBeOnTheScreen();
      expect(screen.getByRole('radio', { name: 'Today' })).toBeChecked();
      await choose('Yesterday');
      expect(button('Date, 25 Dec 2026')).toBeOnTheScreen();
      expect(screen.getByRole('radio', { name: 'Yesterday' })).toBeChecked();
    });

    test('an empty form moves to the new day when I return', async () => {
      await returnAt(NEXT_MORNING);
      expect(button('Date, 26 Dec 2026')).toBeOnTheScreen();
      expect(screen.getByRole('radio', { name: 'Today' })).toBeChecked();
    });

    test('a form I had started keeps its date, now marked Yesterday', async () => {
      await type('Amount (Rs)', '500');
      await returnAt(NEXT_MORNING);
      expect(button('Date, 25 Dec 2026')).toBeOnTheScreen();
      expect(screen.getByRole('radio', { name: 'Yesterday' })).toBeChecked();
    });

    test('a date I had picked stays', async () => {
      await pickDate('2026-12-20');
      await returnAt(NEXT_MORNING);
      expect(button('Date, 20 Dec 2026')).toBeOnTheScreen();
    });
  });

  test('the picker opens on the chosen date, whatever the phone’s time zone', async () => {
    await press('Date, 25 Dec 2026');
    expect(picker).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'date',
        timeZoneName: 'UTC',
        value: new Date('2026-12-25T00:00:00Z'),
      }),
    );
    // Closing it without picking calls nothing.
    expect(button('Date, 25 Dec 2026')).toBeOnTheScreen();
  });

  test('Save doesn’t scroll with the fields, so it stays above the keyboard', () => {
    expect(button('Save')).toBeOnTheScreen();
    const fields = within(screen.getByTestId('fields'));
    expect(fields.getByLabelText('Note')).toBeOnTheScreen();
    expect(fields.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  test('the space for the navigation bar goes while the keyboard is open', async () => {
    const insets = jest.mocked(useSafeAreaInsets);
    const original = insets.getMockImplementation()!;
    // Calls the original for its hooks, whose order must not change.
    const bottomInset = (bottom: number) =>
      insets.mockImplementation(() => ({ ...original(), bottom }));
    // Android reports the keyboard's height as the navigation bar's while it is open.
    bottomInset(300);
    await act(() => DeviceEventEmitter.emit('keyboardDidShow'));
    expect(screen.getByTestId('footer')).toHaveStyle({ paddingBottom: 8 });
    bottomInset(48);
    await act(() => DeviceEventEmitter.emit('keyboardDidHide'));
    expect(screen.getByTestId('footer')).toHaveStyle({ paddingBottom: 56 });
    insets.mockImplementation(original);
  });

  test('a refused save scrolls to the first error', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});
    for (const [field, y] of [
      ['amount', 60],
      ['category', 150],
      ['date', 600],
    ] as const) {
      const layout = { x: 0, y, width: 400, height: 80 };
      await fireEvent(screen.getByTestId(field), 'layout', { nativeEvent: { layout } });
    }
    await type('Amount (Rs)', '500');
    await pickDate('2026-12-26');
    await press('Save');
    expect(errors()).toEqual([CATEGORY_ERROR, DATE_ERROR]);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 150 });
    scrollTo.mockRestore();
  });

  test('has no Delete', () => {
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });

  test('a double tap saves one expense', async () => {
    await type('Amount (Rs)', '500');
    await choose('Transport');
    const { onClick } = button('Save').props;
    await act(async () => {
      onClick({});
      onClick({});
    });
    await expectHeading('December 2026');
    expect(stored()).toHaveLength(1);
  });

  test('says so when the expense can’t be written, and can save it afterwards', async () => {
    breakQueue();
    await type('Amount (Rs)', '500');
    await choose('Transport');
    await press('Save');
    expect(errors()).toEqual(['Something went wrong. Please try again']);
    expect(stored()).toEqual([]);

    db.execSync('DROP TRIGGER broken');
    await press('Save');
    await expectHeading('December 2026');
    expect(stored()).toHaveLength(1);
  });
});

describe('Edit expense', () => {
  let id: string;

  beforeEach(async () => {
    id = addSynced();
    await openEdit();
  });

  test('AC-EXP-08: opens with the saved values', () => {
    expect(screen.getByLabelText('Amount (Rs)').props.value).toBe('500');
    expect(screen.getByRole('radio', { name: 'Transport' })).toBeChecked();
    expect(button('Date, 24 Dec 2026')).toBeOnTheScreen();
    expect(screen.getByLabelText('Note').props.value).toBe('Bus to Kandy');
  });

  test('AC-EXP-08: every field can change, and the date can move to another month', async () => {
    await type('Amount (Rs)', '750');
    await choose('Health & Wellness');
    await pickDate('2026-11-30');
    await type('Note', 'Checkup');
    await press('Save');
    await expectHeading('December 2026');
    expect(screen.queryByRole('button', { name: BUS_LINK })).toBeNull();
    await press('Previous month');
    expect(button('Edit Health & Wellness Rs 750 on 30 Nov 2026')).toBeOnTheScreen();
    expect(stored()).toEqual([
      {
        amount: { amountMinor: 75_000, currency: 'LKR' },
        category: 'HEALTH_WELLNESS',
        date: '2026-11-30',
        note: 'Checkup',
      },
    ]);
    expect(queue()).toEqual(['update']);
  });

  test('a save that changes nothing queues nothing', async () => {
    await type('Amount (Rs)', '750');
    await type('Amount (Rs)', '500');
    await type('Note', ' Bus to Kandy ');
    await press('Save');
    await expectHeading('December 2026');
    expect(stored()).toEqual([BUS]);
    expect(queue()).toEqual([]);
  });

  test('a save that changes nothing keeps another phone’s change, without a notice', async () => {
    db.runSync('UPDATE expense SET version = 2, amount_minor = 60000 WHERE id = ?', id);
    await press('Save');
    await expectHeading('December 2026');
    expect(stored()).toMatchObject([{ amount: { amountMinor: 60_000 } }]);
    expect(queue()).toEqual([]);
  });

  test('AC-EXP-08: an edit has the same validation', async () => {
    await type('Amount (Rs)', '0');
    await pickDate('2026-12-26');
    await press('Save');
    expect(errors()).toEqual([AMOUNT_ERROR, DATE_ERROR]);
    expect(stored()).toEqual([BUS]);
    expect(queue()).toEqual([]);
  });

  test('Delete is beside Save, not among the fields', () => {
    const footer = within(screen.getByTestId('footer'));
    expect(footer.getAllByRole('button')).toEqual([button('Save'), button('Delete')]);
  });

  test('AC-EXP-09: deletes after I confirm', async () => {
    await press('Delete');
    expect(stored()).toEqual([BUS]);
    await answerDelete('Delete');
    await expectHeading('December 2026');
    expect(screen.queryByRole('button', { name: BUS_LINK })).toBeNull();
    expect(stored()).toEqual([]);
    expect(queue()).toEqual(['delete']);
  });

  test('AC-EXP-09: deletes nothing if I cancel', async () => {
    await press('Delete');
    await answerDelete('Cancel');
    await expectHeading('Edit expense');
    expect(stored()).toEqual([BUS]);
    expect(queue()).toEqual([]);
  });

  test('says so when an edit or delete can’t be written, and changes nothing', async () => {
    breakQueue();
    await type('Amount (Rs)', '750');
    await press('Save');
    expect(errors()).toEqual(['Something went wrong. Please try again']);

    // Clears the error, so that the next one can only come from the delete.
    await type('Amount (Rs)', '0');
    await press('Save');
    expect(errors()).toEqual([AMOUNT_ERROR]);
    await press('Delete');
    await answerDelete('Delete');
    expect(errors()).toEqual(['Something went wrong. Please try again']);
    expect(stored()).toEqual([BUS]);
    expect(queue()).toEqual([]);
  });

  describe('AC-EXP-10: another phone’s change was pulled while the form was open', () => {
    const THEIRS: ExpenseDetails = { ...BUS, amount: { amountMinor: 60_000, currency: 'LKR' } };

    /** As a pull would. */
    const pull = () =>
      db.runSync('UPDATE expense SET version = 2, amount_minor = 60000 WHERE id = ?', id);

    test('a save is refused and shows their copy, which I can then edit', async () => {
      await type('Amount (Rs)', '750');
      pull();
      await press('Save');
      expect(errors()).toEqual([CHANGED]);
      expect(screen.getByLabelText('Amount (Rs)').props.value).toBe('600');
      expect(stored()).toEqual([THEIRS]);
      expect(queue()).toEqual([]);

      await type('Amount (Rs)', '750');
      await press('Save');
      await expectHeading('December 2026');
      expect(nextBatch(db)).toMatchObject([{ op: 'update', baseVersion: 2 }]);
    });

    test('a delete is refused, even if it came during the confirmation, until I delete their copy', async () => {
      await press('Delete');
      pull();
      await answerDelete('Delete');
      expect(errors()).toEqual([CHANGED]);
      expect(stored()).toEqual([THEIRS]);
      expect(queue()).toEqual([]);

      await press('Delete');
      await answerDelete('Delete');
      await expectHeading('December 2026');
      expect(stored()).toEqual([]);
      expect(nextBatch(db)).toMatchObject([{ op: 'delete', baseVersion: 2 }]);
    });
  });

  test('AC-EXP-11: a save of an expense deleted elsewhere is refused', async () => {
    await type('Amount (Rs)', '750');
    db.runSync('DELETE FROM expense WHERE id = ?', id);
    await press('Save');
    expect(errors()).toEqual([DELETED]);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(queue()).toEqual([]);
  });

  test('AC-EXP-12: a delete of an expense deleted elsewhere shows no notice', async () => {
    await press('Delete');
    db.runSync('DELETE FROM expense WHERE id = ?', id);
    await answerDelete('Delete');
    await expectHeading('December 2026');
    expect(errors()).toEqual([]);
    expect(queue()).toEqual([]);
  });
});

describe('two quick taps in the list', () => {
  const FOOD: ExpenseDetails = { ...BUS, category: 'FOOD_GROCERIES' };
  const FOOD_LINK = 'Edit Food & Groceries Rs 500 on 24 Dec 2026';

  test.each([
    [BUS_LINK, 'Add expense', 'Edit expense', 'Transport'],
    ['Add expense', BUS_LINK, 'Add expense', null],
    [BUS_LINK, FOOD_LINK, 'Edit expense', 'Transport'],
  ])('%s, then %s: the form keeps to the first', async (first, second, title, category) => {
    addSynced();
    addSynced(FOOD);
    await openApp();
    const taps = [button(first), button(second)].map(({ props }) => props.onClick);
    // The form has opened, but its animation hasn't covered the list yet.
    for (const tap of taps) {
      await act(async () => tap({}));
    }
    await expectHeading(title);
    expect(screen.getByLabelText('Amount (Rs)').props.value).toBe(category ? '500' : '');
    for (const name of ['Transport', 'Food & Groceries']) {
      const checked = screen.getByRole('radio', { name }).props.accessibilityState.checked;
      expect(checked).toBe(name === category);
    }

    await type('Amount (Rs)', '750');
    await choose('Medicine');
    await press('Save');
    await expectHeading('December 2026');
    expect(queue()).toEqual([category ? 'update' : 'create']);
    expect(stored()).toHaveLength(category ? 2 : 3);
  });
});

test('a confirmation of my own earlier change doesn’t block a save', async () => {
  const id = addSynced({ ...BUS, note: 'Bus' });
  updateExpense(db, id, BUS);
  await openEdit();
  await type('Amount (Rs)', '750');
  confirmChange(db, nextBatch(db)[0].changeId, 2);
  await press('Save');
  await expectHeading('December 2026');
  expect(nextBatch(db)).toMatchObject([{ op: 'update', baseVersion: 2 }]);
});

test('an expense that is gone before its form opens can’t be edited', async () => {
  const id = addSynced();
  await openApp();
  db.runSync('DELETE FROM expense WHERE id = ?', id);
  await press(BUS_LINK);
  await expectHeading('Edit expense');
  expect(errors()).toEqual(['This expense was deleted']);
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
});
