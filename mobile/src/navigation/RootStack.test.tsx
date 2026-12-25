import { fireEvent, render, screen } from '@testing-library/react-native';

import App from '../../App';
import { ACCOUNT_A, mockFetch, signInAgain, tokensFor } from '../api/testFixtures';
import { session } from '../session/session';

const heading = (name: string) => screen.findByRole('header', { name });
const tap = async (name: string) => fireEvent.press(await screen.findByRole('button', { name }));

describe('navigation shell', () => {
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

  test.each(['Add expense', 'Edit expense', 'Budgets', 'Settings'])(
    'opens %s from the month view',
    async (name) => {
      await tap('Log in');
      expect(await heading('Month')).toBeOnTheScreen();
      await tap(name);
      expect(await heading(name)).toBeOnTheScreen();
    },
  );
});

describe('AC-AUTH-07 and AC-AUTH-08: opening the app with a session', () => {
  beforeEach(() => session.signIn(tokensFor(ACCOUNT_A, 'first')));
  afterEach(() => session.signOut());

  test('opens on the month view without asking me to log in', async () => {
    await render(<App />);
    expect(await heading('Month')).toBeOnTheScreen();
  });

  test('still opens on the month view when the session has expired', async () => {
    mockFetch(signInAgain(), signInAgain());
    await expect(session.request('GET', '/v1/sync/pull')).rejects.toThrow();
    expect(session.getState().status).toBe('expired');
    await render(<App />);
    expect(await heading('Month')).toBeOnTheScreen();
  });
});
