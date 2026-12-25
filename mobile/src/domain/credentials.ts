export type LogInForm = { email: string; password: string };
export type SignUpForm = LogInForm & { confirmation: string };

export type Credentials = { email: string; password: string };
export type CredentialErrors = { email?: string; password?: string; confirmation?: string };
export type CredentialsResult = { credentials: Credentials } | { errors: CredentialErrors };

export const INVALID_EMAIL = 'Enter a valid email address';

const MAX_EMAIL_LENGTH = 254;
const MIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_LENGTH = 128;
/** Catches typing mistakes only. The server decides. */
const EMAIL = /^[^\s@]+@[^\s@]+$/;

/** Checks the Sign up form before sending it (AC-AUTH-03, E13). */
export function validateSignUp(form: SignUpForm): CredentialsResult {
  const email = form.email.trim();
  const { password, confirmation } = form;
  const errors: CredentialErrors = {};
  if (!EMAIL.test(email) || email.length > MAX_EMAIL_LENGTH) {
    errors.email = INVALID_EMAIL;
  }
  const passwordError = checkNewPassword(password);
  if (passwordError) {
    errors.password = passwordError;
  }
  if (confirmation !== password) {
    errors.confirmation = "Passwords don't match";
  }
  return Object.keys(errors).length > 0 ? { errors } : { credentials: { email, password } };
}

/** Only asks for what is missing: the server says whether the credentials are right. */
export function validateLogIn({ email, password }: LogInForm): CredentialsResult {
  const errors: CredentialErrors = {};
  if (!email.trim()) {
    errors.email = 'Enter your email';
  }
  // The server refuses a password of only spaces as missing.
  if (!password.trim()) {
    errors.password = 'Enter your password';
  }
  return Object.keys(errors).length > 0
    ? { errors }
    : { credentials: { email: email.trim(), password } };
}

/** The rule for a new password (SPEC §5), or null if it is fine. */
function checkNewPassword(password: string): string | null {
  // Counts characters as the server does: an emoji is one, though its `length` is 2.
  const length = [...password].length;
  if (length < MIN_PASSWORD_LENGTH) {
    return 'Use at least 10 characters';
  }
  if (length > MAX_PASSWORD_LENGTH) {
    return 'Use at most 128 characters';
  }
  // Log in refuses these, so the account could never be used again.
  return password.trim() ? null : 'Use more than just spaces';
}
