# ADR-004: Money and time

Status: Accepted · 2026-12-20 · Amended 2026-12-23 (one day of tolerance on future dates, #31; phone's month for budgets, #32;
earliest date, #33) · Amended 2026-12-24 (budget months in separate batches, #33)

## Context
Amounts are whole LKR from 1 to 10,000,000, with "no cents and no fractional arithmetic anywhere" (§5). Totals
have no upper limit, and an account can hold 20,000 expenses (§7). An expense date is a calendar date. "Today"
and month boundaries are Asia/Colombo whatever the phone's zone, and the server rejects future dates using its
own clock (§5). Budgets apply from the first day of the current month and never change earlier months (AC-BUD-01..03).

## Decision
- **Challenge to "integer cents":** the spec has no cents, but we still want a currency seam. Store
  **ISO 4217 minor units**: `amount_minor BIGINT` + `currency CHAR(3)` (`'LKR'`, exponent 2). In v1, validate
  `currency = 'LKR'`, `amount_minor % 100 = 0` and a range of 100..1,000,000,000. All maths stays integer.
- The API and SQLite use the same unit, with the name stating it (`amountMinor`). Only the UI turns 1250000 into
  `Rs 12,500`. A shared table of test cases covers parsing and formatting on both sides.
- **BIGINT everywhere** (Postgres `bigint`, Java `long`, SQLite INTEGER is 64-bit): account sums exceed int32.
- **Dates:** `expense_date DATE`, never a timestamp. Month M is the range `[M-01, M+1-01)`, so time zones only
  matter for "today". The server computes it with `LocalDate.now(ZoneId.of("Asia/Colombo"))`. The app uses a
  fixed `Asia/Colombo` zone (UTC+05:30) and never the device zone, and re-reads "today" when it returns to the
  foreground (AC-MON-06).
- **Future dates** (amendment, 2026-12-23, #31): the server accepts an expense dated up to **tomorrow** in Colombo
  and rejects later ones. The app still blocks anything after its own today (AC-EXP-03). A phone with a fast
  clock can save an expense that is "today" locally but "tomorrow" for the server; rejecting it would lose saved
  data, which §6 forbids.
- **Earliest date** (amendment, 2026-12-23, #33): the server rejects expense dates and budget months before
  4713 BC, which Postgres can't store. Without the check, the insert would fail and stop the rest of a sync batch.
- **Budgets:** rows `(account, category_code, effective_month DATE, amount_minor NULL)`. NULL means cleared.
  A month's budget is the latest row with `effective_month ≤ M`. Setting a budget upserts the row for the
  current month. `currency` is NULL when the amount is.
- **Budget month and version** (amendment, 2026-12-23, #32): "current month" is the phone's when the change was
  made, sent as `effectiveMonth`, so a budget set in January and synced in February still covers January. The
  server rejects a month after tomorrow's in Colombo, or before the category's latest row (AC-BUD-02). The version
  counts per account and category across rows, and 0 means never set. Restarting it each month would let a stale
  edit pass (AC-BUD-07).
- **Budget conflicts** (same amendment): when two phones both set a category's first budget, the second conflicts.
  §5's "creates never conflict" holds for expenses, which have their own IDs; here it would be last-write-wins.
  Clearing a cleared budget counts as done whatever the version, like deleting a deleted expense, unless the
  clear is for a month before the server's.
- **Budget queue** (same amendment): the phone's queue (ADR-002) never merges budget changes with different
  `effectiveMonth`s, or the earlier month would lose its value (AC-BUD-02). They still share the category's version,
  so sync push counts the category as one record and they go in separate batches (amendment, 2026-12-24, #33).

## Consequences
- The ×100 mistake is the main risk. It is limited by unit-named fields and the shared test table.
- Supporting fractional currencies later is a validation change, not a migration.
- An expense can be dated one day ahead on the server. A phone whose clock is more than a day fast can still have
  a saved expense rejected (E16).
- Midnight in Colombo is 18:30 UTC. Server jobs and logs stay in UTC, and only date logic uses Colombo.
- A budget made on a phone whose clock is over a day fast can be rejected near a month's end (E16).
  One with a slow clock can change a past month, back to the category's latest row. Accepting late syncs means the
  server can't tell the two apart.

## Alternatives rejected
- **Whole-rupee INT without currency:** simplest, but closes the currency seam and invites int32 overflow.
- **DECIMAL / floating rupees:** fractional arithmetic the spec forbids. Floats round.
- **TIMESTAMP for expense dates:** makes the month an expense falls in depend on the time zone.
- **Device time zone:** a phone set to another zone would move "today" and months.
- **Rejecting anything after the server's today:** loses an expense the phone already saved, or needs the app to
  keep rejected creates and ask the user to fix them.
- **The server's month for budgets:** the month the user set the budget in would lose it if the sync came later.
