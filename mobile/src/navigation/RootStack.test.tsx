import { act, fireEvent, render, screen } from '@testing-library/react-native';

import App from '../../App';
import { ACCOUNT_A, mockFetch, signInAgain, tokensFor } from '../api/testFixtures';
import { openAccountDatabase } from '../db/database';
import { createExpense } from '../db/expenses';
import { formatDate, formatMonth, monthOf, today } from '../domain/dates';
import { session } from '../session/session';

const heading = (name: string) => screen.findByRole('header', { name });
/** The month view's heading. */
const monthView = () => formatMonth(monthOf(today()));
const tap = async (name: string) => fireEvent.press(await screen.findByRole('button', { name }));

afterEach(() => act(() => session.signOut()));

describe('signed out', () => {
  beforeEach(async () => {
    await render(<App />);
  });

  test('opens on Log in', async () => {
    expect(await heading('Log in')).toBeOnTheScreen();
  });

  test('moves between Log in and Sign up', async () => {
    await tap('Sign up');
    expect(await heading('Sign up')).toBeOnTheScreen();
    await tap('Log in');
    expect(await heading('Log in')).toBeOnTheScreen();
  });
});

describe('signed in', () => {
  beforeEach(async () => {
    session.signIn(tokensFor(ACCOUNT_A, 'first'));
    await render(<App />);
  });

  test.each(['Add expense', 'Budgets', 'Settings'])(
    'opens %s from the month view',
    async (name) => {
      await tap(name);
      expect(await heading(name)).toBeOnTheScreen();
    },
  );

  test('opens Edit expense from a saved expense', async () => {
    const db = openAccountDatabase(ACCOUNT_A);
    createExpense(db, {
      amount: { amountMinor: 50_000, currency: 'LKR' },
      category: 'TRANSPORT',
      date: today(),
      note: '',
    });
    db.closeSync();
    await act(() => session.signOut());
    await act(() => session.signIn(tokensFor(ACCOUNT_A, 'second')));
    await tap(`Edit Transport Rs 500 on ${formatDate(today())}`);
    expect(await heading('Edit expense')).toBeOnTheScreen();
  });

  test('returns to Log in when the session is signed out', async () => {
    await tap('Settings');
    await act(() => session.signOut());
    expect(await heading('Log in')).toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: monthView() })).toBeNull();
  });
});

describe('AC-AUTH-07 and AC-AUTH-08: opening the app with a session', () => {
  beforeEach(() => session.signIn(tokensFor(ACCOUNT_A, 'first')));

  test('opens on the month view without asking me to log in', async () => {
    await render(<App />);
    expect(await heading(monthView())).toBeOnTheScreen();
  });

  test('still opens on the month view when the session has expired', async () => {
    mockFetch(signInAgain(), signInAgain());
    await expect(session.request('GET', '/v1/sync/pull')).rejects.toThrow();
    expect(session.getState().status).toBe('expired');
    await render(<App />);
    expect(await heading(monthView())).toBeOnTheScreen();
  });
});
