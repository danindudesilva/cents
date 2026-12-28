# Cents — MVP Specification

Status: Draft v1 · 2026-12-20 · Platform: Android app + backend API · Currency: LKR only

## 1. Problem and user

**Problem.** Sri Lankan households track day-to-day spending (groceries, bills, transport, medicine)
in notebooks or not at all, so they only find out about overspending at month end. Mobile data is
patchy and prepaid, so an app that needs a connection to record a purchase gets abandoned.

**User.** One adult who manages household money and owns an Android phone (often mid-range, sometimes
offline for days). The user records expenses right after paying, checks the month's totals and wants a
warning before a category budget runs out. The user may have a second phone signed in to the same account.

**Success.** Recording an expense takes under 10 seconds and never fails because the phone is offline.

## 2. Scope

**In scope (MVP)**
- Sign up, log in, log out and change password with email + password.
- Add, edit and delete expenses offline. Changes sync when a connection is available.
- An expense is an amount, one fixed category, a date and an optional note.
- A month view with the month total and a total per category.
- A standing monthly budget per category, with in-app warnings at 80% and 100%.
- Settings: sync status, Sync now, change password, delete account, log out.

**Fixed categories (13):** Food & Groceries, Transport, Housing & Rent, Electricity, Water, Internet,
Phone, Health & Wellness, Medicine, Education, Household, Entertainment, Other.

**Out of scope:** push notifications, custom categories, bill scanning, shared households, bank import,
other currencies, iOS, web app, forgotten-password recovery, data export, more than one budget per
category, translations other than English.

## 3. Screens and flows

| Screen | Purpose |
|---|---|
| Sign up | Email, password, confirm password. |
| Log in | Email and password. Shows lockout and session-expired messages. |
| Month view (home) | Month picker, month total, a row per category with spending (spent / budget / warning state) and an expense list (newest date first). Unsynced expenses carry a "not synced" marker. "+" button. |
| Add / Edit expense | Amount, category, date (defaults to today), note. Save. Delete (edit only). |
| Budgets | One row per category with its current budget (blank = none). |
| Settings | Account email, sync status, Sync now, Change password, Delete account, Log out. |

**Flow F1: first run.** Install → Log in (link to Sign up) → Month view for the current month, empty.

**Flow F2: offline add.** Month view → "+" → enter details → Save. The expense appears at once,
marked not synced. When the phone is next online, it syncs and the marker clears with no user action.

**Flow F3: conflict.** A change made on this phone was based on an older copy. After sync, the phone
shows the server copy and a notice naming the expense, with an "Edit again" action.

**Flow F4: session expired.** Sync pauses and Settings shows "Sign in to resume sync". The app
stays fully usable offline. After the same account signs in, queued changes sync.

## 4. User stories and acceptance criteria

### 4.1 Authentication
**US-AUTH-1:** As a new user, I want to create an account so my expenses are backed up.
- **AC-AUTH-01:** Given a valid, unused email and a password of 10–128 characters, when I sign up,
  then my account is created and I land on the current month view, signed in.
- **AC-AUTH-02:** Given an email already registered (compared case-insensitively, ignoring surrounding spaces),
  when I sign up, then I see "An account with this email already exists" and no account is created.
- **AC-AUTH-03:** Given a password under 10 characters, or a confirmation that doesn't match, when I sign up,
  then sign up is blocked with the matching field error.

**US-AUTH-2:** As a returning user, I want to log in and stay logged in.
- **AC-AUTH-04:** Given correct credentials, when I log in, then I see the current month view, and
  any data this phone holds for this account is shown and syncs.
- **AC-AUTH-05:** Given wrong credentials, when I log in, then I see "Email or password is incorrect"
  (the message never says which one was wrong).
- **AC-AUTH-06:** Given 5 failed logins for one email within 15 minutes, when I try again, then I see
  "Too many attempts. Try again in 15 minutes", even with the correct password, until 15 minutes pass.
- **AC-AUTH-07:** Given I used the app with a connection at least once in the last 60 days, when I open it,
  then I am still signed in without entering my password.
- **AC-AUTH-08:** Given my session has expired (60 days without a successful refresh, or I was signed out remotely),
  when the app next tries to sync, then I can keep viewing and recording expenses, nothing is lost,
  and Settings shows "Sign in to resume sync".
- **AC-AUTH-09:** Given the situation in AC-AUTH-08, when I sign in with the same account, then all queued changes sync.

**US-AUTH-3:** As a user, I want to change my password.
- **AC-AUTH-10:** Given I am online and enter my correct current password and a valid new one, when I
  save, then the password changes, this phone stays signed in, and every other phone on the account
  is signed out (it behaves as in AC-AUTH-08).
- **AC-AUTH-11:** Given a wrong current password, when I save, then I see "Current password is incorrect".
- **AC-AUTH-12:** Given I am offline, when I open Change password, then I see "Connect to the internet to change your password".
- **AC-AUTH-13:** Given a new password the same as my current one, when I save, then I see
  "Choose a password different from your current one" and the password does not change.
- **AC-AUTH-14:** Given 5 failed logins or wrong current passwords for my account's email within 15 minutes, when
  I try to change my password, then I see "Too many attempts. Try again in 15 minutes", even with the correct
  current password, until 15 minutes pass. Wrong current passwords count toward the AC-AUTH-06 lockout.

### 4.2 Expenses
**US-EXP-1:** As a user, I want to record an expense in seconds, online or offline.
- **AC-EXP-01:** Given a whole-rupee amount from 1 to 10,000,000, a category, a date on or before today
  (Asia/Colombo) and a note of up to 200 characters, when I save, then the expense appears in the month of its
  date within 200 ms, whether or not I am online.
- **AC-EXP-02:** Given an amount of 0, a negative amount, decimals or over 10,000,000, when I save, then I see
  "Enter a whole amount between Rs 1 and Rs 10,000,000" and nothing is saved.
- **AC-EXP-03:** Given a date after today in Asia/Colombo, when I save, then I see "Date can't be in the future".
- **AC-EXP-04:** Given no category is chosen, when I save, then I see "Choose a category".
- **AC-EXP-05:** Given the note field, when I type past 200 characters, then input stops at 200 and a counter
  shows 200/200. When I save, leading and trailing spaces are trimmed, and a note that is only spaces is saved as empty.
- **AC-EXP-06:** Given I saved while offline, when the phone regains a connection, then the expense
  syncs without any action from me and its "not synced" marker clears.
- **AC-EXP-07:** Given a sync attempt was cut off after the server received it, when the phone retries,
  then exactly one copy of the expense exists on the server and on every phone.

**US-EXP-2:** As a user, I want to fix or remove a mistake.
- **AC-EXP-08:** Given an expense, when I change any field (with the same validation as AC-EXP-01 to 05)
  and save, then the change shows at once, and if the date moves to another month, totals for both months update.
- **AC-EXP-09:** Given an expense, when I tap Delete and confirm, then it disappears at once and the delete
  syncs like any other change. Without the confirmation, nothing is deleted.
- **AC-EXP-10:** Given phone A and phone B both have version N of an expense, and B's edit already synced
  (making N+1), when A syncs its edit or delete of version N, then A's change is rejected, A shows the
  server copy, and A sees "'<category> Rs <amount> on <date>' was changed on another device. Your change
  wasn't saved." with an "Edit again" action.
- **AC-EXP-11:** Given an expense was deleted on another phone, when this phone syncs an edit of it,
  then the edit is rejected, the expense disappears here, and I see "'<category> Rs <amount> on <date>'
  was deleted on another device."
- **AC-EXP-12:** Given an expense was deleted on another phone, when this phone syncs its own delete of
  it, then the delete counts as done and I see no notice.
- **AC-EXP-13:** Given I edit an expense several times while offline, when it syncs, then only the final
  state is kept, and a conflict (AC-EXP-10) is reported at most once for that expense.

### 4.3 Month view
**US-MON-1:** As a user, I want to see where my money went this month.
- **AC-MON-01:** Given I am signed in, when I open the app, then the month view shows the current month in Asia/Colombo.
- **AC-MON-02:** Given the month view, when I go back, then I can browse any earlier month. Going
  forward stops at the current month.
- **AC-MON-03:** Given expenses in a month, when I view that month, then the month total equals the sum of its expenses, each
  category total equals the sum of that category's expenses, and categories with no spending are not listed.
- **AC-MON-04:** Given unsynced expenses, when I view their month, then they are included in all totals and warnings.
- **AC-MON-05:** Given a month with no expenses, when I view it, then I see "No expenses in <Month YYYY>" and a button to add one.
- **AC-MON-06:** Given the app stays open across midnight on the last day of a month (Asia/Colombo), when
  I next look at or return to the app, then "today" and the current month have moved to the new date.

### 4.4 Budgets
**US-BUD-1:** As a user, I want a monthly limit per category and a warning before I exceed it.
- **AC-BUD-01:** Given the Budgets screen, when I set a whole-rupee budget of 1 to 10,000,000 for a
  category, then it applies to the current month and every later month until I change it.
- **AC-BUD-02:** Given a budget changed in month M, when I view a month before M, then that month shows
  the budget that was in force then.
- **AC-BUD-03:** Given a category with a budget, when I clear it, then that category shows no budget and no warnings from the
  current month on.
- **AC-BUD-04:** Given spending in a category is at least 80% but below 100% of its budget, when I view the
  month, then its row shows an amber "80% used" state.
- **AC-BUD-05:** Given spending is at or above 100% of the budget, when I view the month, then the row shows a red "Over budget by Rs X"
  state (Rs 0 at exactly 100%).
- **AC-BUD-06:** Given a category in the *current* month with a budget, when a save, edit or delete moves its
  spending across the 80% or 100% threshold, then a banner appears once, for example "Food & Groceries: 82% of budget used".
  Saving again within the same state shows no new banner.
- **AC-BUD-07:** Given I edit budgets offline, when the phone regains a connection, then they sync like expenses (AC-EXP-06 and AC-EXP-07), and a
  stale budget edit is rejected with "Budget for <category> was changed on another device", showing the server value.

### 4.5 Settings and account
**US-SET-1:** As a user, I want to know my data is safe on the server.
- **AC-SET-01:** Given I am signed in, when I open Settings, then I see one of: "All changes synced · last synced <relative time>",
  "<N> changes waiting to sync", "Offline · <N> changes waiting", or "Sign in to resume sync".
- **AC-SET-02:** Given I am online, when I tap Sync now, then sync runs at once and the status updates when it finishes.
- **AC-SET-03:** Given unsynced changes, when a sync fails because of a server or network error, then the status shows "Last sync
  failed · will retry" and retries automatically. No changes are lost.

**US-SET-2:** As a user, I want to log out and come back to my data.
- **AC-SET-04:** Given I am signed in (online or offline, with or without unsynced changes), when I log out, then I return to
  Log in and this phone keeps my data, including unsynced changes, for my account.
- **AC-SET-05:** Given I logged out, when *the same* account logs in on this phone, then my data
  reappears and any unsynced changes sync.
- **AC-SET-06:** Given I logged out, when *a different* account logs in on this phone, then it never sees,
  counts or syncs the first account's data.

**US-SET-3:** As a user, I want to delete my account and all my data.
- **AC-SET-07:** Given I am online, when I choose Delete account, then I see a warning ("This permanently
  deletes your account and all expenses and budgets. This cannot be undone." plus the number of
  unsynced changes that will be lost) and must enter my password.
- **AC-SET-08:** Given the correct password, when I confirm, then all my server data is permanently
  deleted at once, every phone signed in to the account is signed out, this phone's data for the
  account is erased, and I return to Log in. Signing in again with that email fails as an unknown account.
- **AC-SET-09:** Given I am offline, when I choose Delete account, then I see "Connect to the internet to
  delete your account".
- **AC-SET-10:** Given someone no longer has the app, when they open the public account-deletion web page, then it
  explains how to request deletion by email, and the request is completed within 30 days.

## 5. Domain rules

**Money**
- All amounts are whole Sri Lankan rupees (LKR): integers from 1 to 10,000,000. There are no cents and no
  fractional arithmetic anywhere.
- Amounts are shown as `Rs 12,500` (comma thousands separators). Totals have no upper limit.

**Categories**
- The 13 categories in §2 are fixed and identical on every phone and on the server.
- Every expense has exactly one category.

**Time zone and dates**
- "Today" and month boundaries are always calculated in Asia/Colombo (UTC+05:30, no daylight saving),
  whatever the phone's time zone.
- An expense's date is a calendar date with no time of day. It belongs to the calendar month of that date.
- An expense's date must be on or before today in Asia/Colombo. The app checks this against the phone's clock.
  The server checks against its own clock and allows one extra day, so a phone whose clock is slightly fast
  loses nothing. It rejects any later date. There is no earliest date,
  except that the server rejects dates before 4713 BC, which it can't store.

**Budgets**
- A category has at most one budget amount in force at a time.
- Setting or clearing a budget takes effect from the first day of the current month.
- A month's budget for a category is the value in force for that month. Changes never alter earlier months.
- Warning thresholds compare a category's spending in a month with that month's budget:
  spent ≥ 80% shows amber, and spent ≥ 100% shows red.

**Idempotency**
- Every create, edit and delete made on a phone gets a unique key when it is made, not when it is sent.
- If the server receives the same key again, it returns the original outcome and does not apply the change twice.
- The server honours keys for at least 90 days. A phone sends changes in the order they were made.

**Versioning and conflicts**
- Every expense and budget has a version that increases with each accepted change.
- An edit or delete states the version it was based on. If that is not the current version, the change is
  rejected and the phone adopts the server copy. There is no automatic merge, and there is no last-write-wins.
- Creates never conflict.
- If the record was already deleted on the server, an edit is rejected (deleted elsewhere) and a
  delete counts as done.

**Sync**
- The phone syncs when the app opens, after each change while online, when the connection returns, and on Sync now.
- The phone always shows its local data straight away. Sync never blocks viewing or recording.

**Accounts and deletion**
- Email is unique, compared case-insensitively. Passwords are 10–128 characters.
- A session stays valid for 60 days after its last successful refresh. A session refresh is single-use, except
  that a retry after a lost refresh response still succeeds (see §7).
- Deleting an expense or an account is permanent. There is no undo or recycle bin.
- Local data belongs to one account and is never shown to, counted for or synced by another account.

## 6. Error cases as the user sees them

| # | Situation | What the user sees | What the user can do |
|---|---|---|---|
| E1 | Invalid amount | "Enter a whole amount between Rs 1 and Rs 10,000,000" | Correct and save |
| E2 | Future date | "Date can't be in the future" | Pick another date |
| E3 | No category | "Choose a category" | Choose one |
| E4 | Saving while offline | Nothing blocks the save. The expense shows "not synced" | Nothing needed |
| E5 | Server down or timeout during sync | Status "Last sync failed · will retry" | Wait, or tap Sync now |
| E6 | Stale edit or delete | "'…' was changed on another device. Your change wasn't saved." | Edit again |
| E7 | Edit of an expense deleted elsewhere | "'…' was deleted on another device." | Re-add it if needed |
| E8 | Stale budget edit | "Budget for <category> was changed on another device" | Set it again |
| E9 | Session expired or signed out remotely | Status "Sign in to resume sync", plus a banner on the month view | Sign in again |
| E10 | Wrong credentials | "Email or password is incorrect" | Retry |
| E11 | Login or change-password lockout | "Too many attempts. Try again in 15 minutes" | Wait |
| E12 | Email already registered | "An account with this email already exists" | Log in instead |
| E13 | Weak password | "Use at least 10 characters" | Choose another |
| E14 | Change password or delete account while offline | "Connect to the internet to …" | Retry when online |
| E15 | Wrong password when deleting account | "Password is incorrect" and nothing is deleted | Retry |
| E16 | Sync rejected for a reason not listed above | "Couldn't sync '…'. It has been restored from the server." | Edit again |
| E17 | App version too old for the server | "Please update Cents to keep syncing" (data kept locally) | Update the app from Play Store |
| E18 | Wrong current password when changing password | "Current password is incorrect" and nothing changes | Retry |
| E19 | New password same as the current one | "Choose a password different from your current one" | Choose another |

No error ever loses data the user has saved, except account deletion, which the user confirms explicitly.

## 7. Non-functional requirements

**Performance**
- Cold start to an interactive month view: ≤ 2.0 s on a mid-range phone (e.g. 4 GB RAM, Android 11).
- A saved expense appears in the month view in ≤ 200 ms, online or offline.
- Month view with 500 expenses in the month: scrolls at ≥ 55 fps and opens in ≤ 500 ms.
- Syncing 100 queued changes: ≤ 15 s on a 3G connection (1 Mbps, 300 ms latency).
- Server response time: p95 ≤ 300 ms and p99 ≤ 1 s at 50 requests/s.

**Capacity**
- 20,000 expenses per account with no breach of the numbers above.
- 10,000 registered accounts on a single server instance with no architecture change.
- The app installs at ≤ 30 MB.

**Availability and durability**
- The server is available 99.5% of each month. The app is fully usable offline during outages.
- Server backups run daily and are kept for 14 days. RPO ≤ 24 h and RTO ≤ 4 h.
- Zero loss of acknowledged changes. A change the phone recorded survives app kill, phone restart and
  low battery shutdown.

**Security and privacy**
- All traffic is encrypted in transit and passwords are never stored or logged in readable form.
- Session credentials are kept in the phone's secure storage, never in plain app storage.
- Short-lived access lasts 15 minutes. A session lasts 60 days, extended by each refresh. Each refresh replaces the
  previous credential, and reuse of an old one signs out that session. Exception: if the old credential comes back
  and its replacement has never been used (the response was lost), the refresh succeeds and the unused
  replacement stops working.
- Logs contain no passwords, tokens, notes or amounts tied to an email.
- Server data for a deleted account is purged immediately. Backups containing it expire within 14 days.

**Compatibility and accessibility**
- Android 7.0 (API 24) and newer, in portrait orientation, in English.
- Touch targets ≥ 48 dp. Text scales with the system font size up to 200% without clipping.
  Warning states use text as well as colour.

## 8. Open questions

1. **Password recovery:** with no forgotten-password flow, a user who forgets their password loses
   their account. Do we add email reset once a transactional email provider is acceptable?
2. **Health & Wellness vs Medicine:** does the split (doctor visits and tests vs pharmacy purchases) match how
   users think, or will they get confused?
3. **Long-offline cap:** should we warn when changes have been unsynced for more than N days (e.g. 30)?
4. **Languages:** is Sinhala and/or Tamil needed for the target users at launch?
5. **Export:** is a CSV export expected soon enough to plan its shape now?
6. **Deletion requests by email:** who handles them, and from which address?
7. **Budget for past months:** should users ever be able to correct a past month's budget? (Currently they can't.)
8. **Thresholds:** are 80% and 100% fixed for everyone, or should they be adjustable later?
