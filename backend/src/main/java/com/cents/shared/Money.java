package com.cents.shared;

/**
 * An amount in ISO 4217 minor units (ADR-004). v1 accepts only whole LKR (multiples of 100) and
 * never a negative amount. The constructor allows any total; {@link #expenseAmount} adds the range
 * of a single expense.
 */
public record Money(long amountMinor, String currency) {

  public static final String LKR = "LKR";
  public static final Money ZERO = new Money(0, LKR);

  private static final long MIN_EXPENSE_MINOR = 100; // Rs 1
  private static final long MAX_EXPENSE_MINOR = 1_000_000_000; // Rs 10,000,000
  private static final long MINOR_PER_RUPEE = 100;

  public Money {
    if (!LKR.equals(currency)) {
      throw new IllegalArgumentException("Only LKR is supported");
    }
    if (amountMinor < 0 || amountMinor % MINOR_PER_RUPEE != 0) {
      throw new IllegalArgumentException("Amount must be a non-negative whole number of rupees");
    }
  }

  /** The amount of a single expense or budget: Rs 1 to Rs 10,000,000 (SPEC §5, E1). */
  public static Money expenseAmount(long amountMinor, String currency) {
    Money money = new Money(amountMinor, currency);
    if (amountMinor < MIN_EXPENSE_MINOR || amountMinor > MAX_EXPENSE_MINOR) {
      throw new IllegalArgumentException("Expense amount must be between Rs 1 and Rs 10,000,000");
    }
    return money;
  }

  /** Totals have no upper limit, but overflow fails loudly instead of wrapping. */
  public Money plus(Money other) {
    if (!currency.equals(other.currency)) {
      throw new IllegalArgumentException("Cannot add different currencies");
    }
    return new Money(Math.addExact(amountMinor, other.amountMinor), currency);
  }
}
