import { type CategoryCode, categoryLabel } from './categories';
import { type CalendarDate, formatDate } from './dates';
import { formatMoney, type Money, parseAmount } from './money';

/** What the user entered on the Add / Edit expense screen. */
export type ExpenseForm = {
  amountText: string;
  category: CategoryCode | null;
  date: CalendarDate;
  note: string;
};

export type ExpenseDetails = {
  amount: Money;
  category: CategoryCode;
  date: CalendarDate;
  note: string;
};

export type ExpenseErrors = { amount?: string; category?: string; date?: string };

/** Use as the note input's `maxLength`, so typing stops there (AC-EXP-05). */
export const MAX_NOTE_LENGTH = 200;

export function noteCounter(note: string): string {
  return `${note.length}/${MAX_NOTE_LENGTH}`;
}

/** Checks a form before saving (E1 to E3). `today` is today in Colombo, from dates.ts. */
export function validateExpense(
  form: ExpenseForm,
  today: CalendarDate,
): { expense: ExpenseDetails } | { errors: ExpenseErrors } {
  const { category, date } = form;
  const amount = parseAmount(form.amountText);
  const errors: ExpenseErrors = {};
  if (!amount) {
    errors.amount = 'Enter a whole amount between Rs 1 and Rs 10,000,000';
  }
  if (!category) {
    errors.category = 'Choose a category';
  }
  if (date > today) {
    errors.date = "Date can't be in the future";
  }
  if (!amount || !category || errors.date) {
    return { errors };
  }

  const note = form.note.trim();
  if (note.length > MAX_NOTE_LENGTH) {
    // The input prevents this. The server would reject the expense after it was saved here.
    throw new RangeError(`Note is longer than ${MAX_NOTE_LENGTH} characters`);
  }
  return { expense: { amount, category, date, note } };
}

export function sameExpense(a: ExpenseDetails, b: ExpenseDetails): boolean {
  return (
    a.amount.amountMinor === b.amount.amountMinor &&
    a.amount.currency === b.amount.currency &&
    a.category === b.category &&
    a.date === b.date &&
    a.note === b.note
  );
}

/** E6: another phone changed the expense first. */
export function changedElsewhere(expense: ExpenseDetails): string {
  return `${nameOf(expense)} was changed on another device. Your change wasn't saved.`;
}

/** E7: another phone deleted the expense first. */
export function deletedElsewhere(expense: ExpenseDetails): string {
  return `${nameOf(expense)} was deleted on another device.`;
}

/** E16: the server refused this phone's change, and its copy is back. */
export function restoredFromServer(expense: ExpenseDetails): string {
  return `${notSynced(expense)} It has been restored from the server.`;
}

/** E16 for an expense that the server doesn't have, so nothing could be restored. */
export function notSynced(expense: ExpenseDetails): string {
  return `Couldn't sync ${nameOf(expense)}.`;
}

/**
 * What is different now from the change that was refused. It doesn't say the other phone changed these:
 * the phone no longer has the version that both started from.
 */
export function currentVersion(mine: ExpenseDetails, current: ExpenseDetails): string {
  if (sameExpense(mine, current)) {
    return 'It already matches your change.';
  }
  const what = [
    current.category !== mine.category && categoryLabel(current.category),
    current.amount.amountMinor !== mine.amount.amountMinor && formatMoney(current.amount),
  ].filter(Boolean);
  const date = current.date !== mine.date && formatDate(current.date);
  const main = [what.join(' '), date].filter(Boolean).join(' on ');
  const note =
    current.note !== mine.note && (current.note ? `note "${shorten(current.note)}"` : 'no note');
  return `Now: ${[main, note].filter(Boolean).join(', ')}`;
}

/** A whole note could push the notice's buttons off a small screen with large text. */
function shorten(note: string): string {
  // By character, so that an emoji is not cut in half.
  const characters = [...note];
  return characters.length > 40 ? `${characters.slice(0, 40).join('')}…` : note;
}

function nameOf({ amount, category, date }: ExpenseDetails): string {
  return `'${categoryLabel(category)} ${formatMoney(amount)} on ${formatDate(date)}'`;
}
