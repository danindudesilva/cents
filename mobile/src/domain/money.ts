/**
 * An amount in ISO 4217 minor units (ADR-004), following the same rules as the backend's Money.
 * `amountMinor` is always a safe integer, so sums stay exact. Build one with the functions below.
 */
export type Money = { readonly amountMinor: number; readonly currency: 'LKR' };

const MINOR_PER_RUPEE = 100;
const MIN_EXPENSE_MINOR = 100; // Rs 1
const MAX_EXPENSE_MINOR = 1_000_000_000; // Rs 10,000,000

/** Any total: whole rupees, zero or more. */
export function money(amountMinor: number, currency: string): Money {
  if (currency !== 'LKR') {
    throw new RangeError('Only LKR is supported');
  }
  if (
    !Number.isSafeInteger(amountMinor) ||
    amountMinor < 0 ||
    amountMinor % MINOR_PER_RUPEE !== 0
  ) {
    throw new RangeError('Amount must be a non-negative whole number of rupees');
  }
  return { amountMinor, currency };
}

/** The amount of a single expense or budget: Rs 1 to Rs 10,000,000 (SPEC §5, E1). */
export function expenseAmount(amountMinor: number, currency: string): Money {
  const amount = money(amountMinor, currency);
  if (amountMinor < MIN_EXPENSE_MINOR || amountMinor > MAX_EXPENSE_MINOR) {
    throw new RangeError('Expense amount must be between Rs 1 and Rs 10,000,000');
  }
  return amount;
}

/**
 * Reads the rupees a user typed for an expense or budget, or null if they are not valid (E1).
 * Also accepts what formatMoney produces.
 */
export function parseAmount(text: string): Money | null {
  const match = /^(?:Rs )?(\d+|\d{1,3}(?:,\d{3})+)$/.exec(text.trim());
  if (!match) {
    return null;
  }
  const amountMinor = Number(match[1].replaceAll(',', '')) * MINOR_PER_RUPEE;
  if (amountMinor < MIN_EXPENSE_MINOR || amountMinor > MAX_EXPENSE_MINOR) {
    return null;
  }
  return expenseAmount(amountMinor, 'LKR');
}

/** `Rs 12,500`, whatever the phone's locale. */
export function formatMoney({ amountMinor }: Money): string {
  const rupees = String(amountMinor / MINOR_PER_RUPEE);
  return `Rs ${rupees.replace(/\B(?=(\d{3})+$)/g, ',')}`;
}

/** `12500`, for an amount the user can edit. Without commas, deleting a digit leaves a valid amount. */
export function amountInput({ amountMinor }: Money): string {
  return String(amountMinor / MINOR_PER_RUPEE);
}
