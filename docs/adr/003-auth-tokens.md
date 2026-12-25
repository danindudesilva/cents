# ADR-003: Authentication and sessions

Status: Accepted · 2026-12-20 · Amended 2026-12-21 (Idempotency-Key exemption, #27; flaky-network exception
signed off and implemented, #30) · Amended 2026-12-22 (sign up and log in without Idempotency-Key, lockout
window, #28) · Amended 2026-12-22 (change password, #29) · Amended 2026-12-23 (log in returns 400 for wrong
credentials, #64) · Amended 2026-12-25 (lost sign up response, #41)

## Context
Email + password. Access lasts 15 min and a session lasts 60 days, sliding on refresh. Refresh is single-use, and
reuse of an old credential signs the session out (§7). Changing the password signs out every *other* phone, and
deleting the account signs out all phones (AC-AUTH-10, AC-SET-08). Lockout is 5 failures per email in 15 min
(AC-AUTH-06). The app stays usable offline when the session expires (AC-AUTH-08).

## Decision
- **Access token:** a JWT (15 min) signed by the server, carrying `sub` (account) and `sid` (session).
  **Challenge:** a stateless JWT would let a signed-out phone keep syncing for up to 15 min. That breaks
  AC-AUTH-10 and leaves a window after a password change made because of a compromise. Every request therefore
  checks that `sid` is still active (one PK lookup), so revocation takes effect at once.
- **Refresh token:** 256-bit random and opaque. Only its SHA-256 hash is stored, in `session_token(session_id,
  hash, used_at)`. Each refresh rotates it and extends the session to now + 60 days. Presenting a used token
  revokes the whole session.
- **Flaky-network exception (signed off, SPEC §5 and §7):** on 3G a refresh response can be lost and the retry then looks
  like reuse, which signs out an honest user (E9). If the predecessor is presented and its successor has
  **never been used**, rotate again and invalidate the unused successor. Reuse after the successor was used
  still revokes. Each token records its current successor (`successor_hash`). The discarded successor is marked
  used, so presenting it later revokes the session. Tokens used before this change have no recorded successor,
  so a retry with one still revokes.
- **No Idempotency-Key on refresh or logout** (amendment, 2026-12-21). §5 Idempotency covers changes made on a
  phone. These calls change only the session. A refresh token is single-use, so the token already identifies the
  request, and a lost response is handled by the flaky-network exception (T07). A repeated logout gets 401, which
  the app treats as signed out. Change password and delete account decide this in their own tasks.
- **No Idempotency-Key on sign up or log in** (amendment, 2026-12-22, #28). A retry after a lost response gets 409 "An
  account with this email already exists" (E12). The app shows that message and the user logs in by hand
  (amendment, 2026-12-25, #41). It never logs in automatically: AC-AUTH-02 requires the message, and a wrong
  password would count toward the lockout. The unique normalised email means a retry can never create a second
  account. Sign up needs no idempotency store. **Log in** is exempt too: a retry is just another login. A lost
  response leaves an unused session, which expires after 60 days.
- **Change password** (amendment, 2026-12-22, #29): `POST /v1/auth/password` with the current and new
  password. In one transaction it locks the email's `login_lockout` row, which serialises changes and logins
  for the account. It then re-checks that the caller's session is still active, and reads the hash only
  after taking the lock. It stores the new hash and revokes every other session of the account. The caller's
  session stays active (AC-AUTH-10). If a concurrent change signed the caller out while it waited, the
  response is 401 "Sign in to resume sync" with `WWW-Authenticate: Bearer`, the same as a revoked token.
  The password has no version: the lock serialises changes, and the current password is the precondition.
  - **No Idempotency-Key yet** (temporary). It arrives with the idempotency store (#33, #65). Until then, a
    retry after a lost response gets 403 and counts one failure, though the password did change. Change
    password is an online call the user makes, never a queued sync change, so this happens only when the user
    resubmits after a network error. This phone stays signed in either way.
  - **Wrong current password → 403** "Current password is incorrect" (AC-AUTH-11). The request's HTTP
    credentials (the bearer token) are valid. The server refuses the action because the re-entered password
    in the body is wrong (RFC 9110 §15.5.4). A 401 would tell the app its token is invalid (RFC 6750 §3.1),
    and the app would wrongly sign out (E9). So 401 keeps one meaning on protected endpoints: a rejected or
    revoked token.
  - **Lockout:** a wrong current password counts as a failed login for the account's email (AC-AUTH-14), on
    the same sliding window. While locked it returns 429 "Too many attempts. Try again in 15 minutes", even with
    the correct password. A successful change clears the failures. Each request checks one guess, so guessing
    is capped at 5 per 15 minutes. Request validation (400) runs before the lockout check. It checks no
    password, so it reveals nothing.
  - **Same password:** a new password equal to the current one is rejected with 400 on `newPassword`
    (AC-AUTH-13). This is checked on the request, before any password check, so it reveals nothing.
- **Passwords:** Argon2id. **Challenge:** BCrypt silently ignores bytes beyond 72, and §5 allows 128 chars.
- **Lockout:** failures are counted in Postgres per normalised email (trimmed, lower-cased), so the count
  survives a restart. The response never reveals which credential was wrong (AC-AUTH-05). Detail (amendment, #28):
  5 failures within any 15 minutes (a sliding window, kept as one `login_lockout` row per email) lock the email
  until 15 min after the 5th. Attempts while locked aren't counted and don't extend it. A successful login clears
  the failures. Emails with no account are counted and locked the same way, and a login for one still runs an
  Argon2 check, so neither the lockout nor the response time reveals whether an account exists.
- **Wrong login credentials → 400** "Email or password is incorrect" (amendment, 2026-12-23, #64). The body is
  the same whether or not the email has an account (AC-AUTH-05). Log in takes no HTTP authentication scheme, so
  a 401 could carry no true `WWW-Authenticate` challenge (RFC 9110 §15.5.2). OAuth 2.0's password grant returns
  400 `invalid_grant` for wrong resource-owner credentials (RFC 6749 §5.2), and log in follows it. So 401 keeps
  one meaning across the whole API: a rejected or revoked token. Lockout stays 429. Request validation errors
  are also 400. The app tells them apart by the body: validation errors carry field `errors`, wrong credentials
  have none, and the app matches on the `detail`.
- **On the phone:** the refresh token goes in expo-secure-store and the access token stays in memory only.
  There is one SQLite file per account ID. Logout keeps it and account deletion erases it, so another account
  never sees the data (AC-SET-04..06). The app runs **at most one refresh at a time**: other requests wait for
  its result. Two parallel refreshes with one token both succeed, but only the later token stays live, and
  keeping the other one signs the phone out on its next refresh.

## Consequences
- Per-request session lookup costs one indexed read, which is acceptable at 50 req/s on one instance.
- 401 on sync → the app pauses sync and shows "Sign in to resume sync". The queue is kept (AC-AUTH-08/09).
- Refresh, logout, sign up, log in and (until #65) change password are the exception to the root CLAUDE.md rule
  that every change takes an Idempotency-Key. A refresh whose response is lost is retried with the old token and succeeds (T07). A sign up
  whose response is lost costs the user one extra login.
- Anyone who knows an email can lock it for 15 minutes with 5 wrong passwords. This is accepted as the price of
  AC-AUTH-06. Rows for emails that never log in successfully stay in `login_lockout`; one row per email bounds them.
- Someone holding a stolen old token can keep rotating while the honest phone has not used its successor; the
  honest phone's next refresh then revokes the session, so the theft is still caught.
- Logs redact `Authorization` headers and token and password fields.
- Someone holding a stolen access token can lock the account's email for 15 minutes by guessing the current
  password. This is the same price as AC-AUTH-06, and it caps guessing at 5 tries per 15 minutes.

## Alternatives rejected
- **Pure stateless JWT:** can't sign phones out immediately.
- **Long-lived access tokens only:** no revocation, and a token leak lasts 60 days.
- **Server sessions with cookies:** fine for web, awkward for a mobile client and offline expiry.
- **Third-party IdP (Auth0, Firebase Auth):** cost, vendor lock-in and more moving parts for email + password.
- **Idempotency-Key on refresh:** replaying the stored response would hand the same new refresh token to a second
  caller, which breaks single-use; T07's grace rule covers the honest retry instead.
- **401 for a wrong current password:** 401 is about the request's HTTP credentials. Here the token is valid, and
  a 401 must carry a `WWW-Authenticate` challenge (RFC 9110 §15.5.2) that would wrongly say the token failed.
  Leaving the header out to avoid a sign-out breaks that MUST.
- **401 for wrong login credentials:** a 401 must carry a `WWW-Authenticate` challenge, and log in has none
  to offer. It would also give 401 a second meaning next to a rejected token, which the app treats as signed out.
- **403 for wrong login credentials:** change password returns 403 because its request carries a valid token:
  the server knows who is asking and refuses the action. Log in carries no token, so there is no one to refuse:
  the email and password in the body are what is being checked.
- **422 for a wrong current password:** the request is well-formed, so the problem is a refusal, not unprocessable content.
- **Recognising a change-password retry from the stored hash** (a wrong current password, but the new one is
  already stored, gives 204): it reports success for a typo whose new password is the real one, and it tests
  two guesses per counted failure.
- **Building the idempotency store in #29:** new infrastructure that #33 builds for sync anyway.
- **Fixed lockout window from the 1st failure:** 4 failures late in one window plus 4 early in the next would be
  8 within minutes without a lock, which breaks AC-AUTH-06.
