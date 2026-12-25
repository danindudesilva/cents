import { ApiError, NetworkError } from '../../api/http';
import { INVALID_EMAIL } from '../../domain/credentials';
import { SessionExpiredError } from '../../session/session';

/** Statuses whose `detail` is written for the user: E10, E12, E17 and E11. */
const SHOWN_STATUSES = [400, 409, 426, 429];

/** What to show after a failed log in or sign up: under the email, or for the whole form. */
export function errorMessage(error: unknown): { email?: string; form?: string } {
  if (error instanceof SessionExpiredError) {
    // A later log in or sign out replaced this attempt, so there is nothing to tell the user.
    return {};
  }
  if (error instanceof NetworkError) {
    return { form: "Couldn't reach the server. Check your connection and try again" };
  }
  if (error instanceof ApiError) {
    if (error.errors.some(({ field }) => field === 'email')) {
      return { email: INVALID_EMAIL };
    }
    if (error.detail && error.errors.length === 0 && SHOWN_STATUSES.includes(error.status)) {
      return { form: error.detail };
    }
  }
  return { form: 'Something went wrong. Please try again' };
}
