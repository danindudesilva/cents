import { MutationCache } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';

import App from '../../../App';
import { ACCOUNT_A, mockFetch, problem, reply, tokensFor, updateApp } from '../../api/testFixtures';
import { openAccountDatabase } from '../../db/database';
import { createExpense } from '../../db/expenses';
import { session } from '../../session/session';

// The real month view, plus the notes in the open database, which it doesn't show until #43.
jest.mock('../MonthScreen', () => {
  const { Text } = jest.requireActual('react-native');
  const { MonthScreen } = jest.requireActual('../MonthScreen');
  const { useAccountDatabase } = jest.requireActual<typeof import('../../db/AccountDatabase')>(
    '../../db/AccountDatabase',
  );
  function MonthWithNotes(props: object) {
    const rows = useAccountDatabase().getAllSync<{ note: string }>('SELECT note FROM expense');
    return (
      <>
        <MonthScreen {...props} />
        {rows.map(({ note }) => (
          <Text key={note}>{note}</Text>
        ))}
      </>
    );
  }
  return { MonthScreen: MonthWithNotes };
});

const EMAIL = 'a@example.com';
const PASSWORD = 'correct horse';
const WRONG = 'Email or password is incorrect';
const LOCKED = 'Too many attempts. Try again in 15 minutes';
const TAKEN = 'An account with this email already exists';
const OFFLINE = "Couldn't reach the server. Check your connection and try again";
const UNKNOWN = 'Something went wrong. Please try again';

const tokens = tokensFor(ACCOUNT_A, 'first');
const wrongCredentials = () => problem(400, WRONG);
const lockedOut = () => problem(429, LOCKED);

const button = (name: string) => screen.getByRole('button', { name });
/** TanStack Query tells the screen about changes in a timer. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 5)));
const press = async (name: string) => {
  await fireEvent.press(button(name));
  await settle();
};
const type = (label: string, text: string) =>
  fireEvent.changeText(screen.getByLabelText(label), text);
const expectHeading = async (name: string) =>
  expect(await screen.findByRole('header', { name })).toBeOnTheScreen();

async function openLogIn() {
  await render(<App />);
  await expectHeading('Log in');
}

async function openSignUp() {
  await openLogIn();
  await press('Sign up');
  await expectHeading('Sign up');
}

async function logIn(password = PASSWORD) {
  await type('Email', EMAIL);
  await type('Password', password);
  await press('Log in');
}

type SignUpInput = { email?: string; password?: string; confirmation?: string };

async function signUp(input: SignUpInput = {}) {
  const { email = EMAIL, password = PASSWORD, confirmation = password } = input;
  await type('Email', email);
  await type('Password', password);
  await type('Confirm password', confirmation);
  await press('Sign up');
}

/** An answer that arrives when the test says so. */
function delayed() {
  let answer!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => (answer = resolve));
  return { response, answer };
}

afterEach(() => act(() => session.signOut()));

describe('Sign up', () => {
  beforeEach(openSignUp);

  test('AC-AUTH-01: creates the account and lands on the month view, signed in', async () => {
    const server = mockFetch(reply(201, tokens));
    await signUp({ email: ` ${EMAIL} ` });
    await expectHeading('Month');
    expect(server.requests()).toEqual([
      { path: '/v1/auth/signup', body: { email: EMAIL, password: PASSWORD } },
    ]);
    expect(session.getState()).toMatchObject({ status: 'signedIn', accountId: ACCOUNT_A });
  });

  test('AC-AUTH-02: says the email is already registered', async () => {
    mockFetch(problem(409, TAKEN));
    await signUp();
    expect(await screen.findByText(TAKEN)).toBeOnTheScreen();
    await expectHeading('Sign up');
    expect(session.getState().status).toBe('signedOut');
  });

  test.each([
    [{ password: 'x'.repeat(9) }, ['Use at least 10 characters']],
    [{ password: 'x'.repeat(129) }, ['Use at most 128 characters']],
    [{ confirmation: 'other horse' }, ["Passwords don't match"]],
    [
      { password: 'short', confirmation: 'other' },
      ['Use at least 10 characters', "Passwords don't match"],
    ],
    [{ email: 'nobody' }, ['Enter a valid email address']],
  ])('AC-AUTH-03: %j is blocked with the field’s error', async (input, messages) => {
    const server = mockFetch();
    await signUp(input);
    expect(screen.getAllByRole('alert').map(({ props }) => props.children)).toEqual(messages);
    expect(server.requests()).toEqual([]);
  });

  test('an email only the server refuses gets the field’s error', async () => {
    const errors = [{ field: 'email', message: 'must be a well-formed email address' }];
    mockFetch(problem(400, 'Some fields are invalid', { errors }));
    await signUp();
    expect(await screen.findByText('Enter a valid email address')).toBeOnTheScreen();
    expect(screen.queryByText('Some fields are invalid')).toBeNull();
  });

  test('I can’t leave while the sign up is pending, so I see its error', async () => {
    const slow = delayed();
    mockFetch(slow.response);
    await signUp();
    const linkWasDisabled = button('Log in').props.accessibilityState?.disabled;
    // Answered before any check can fail, so that Jest isn't left with a pending request.
    slow.answer(problem(409, TAKEN));
    await settle();
    expect(linkWasDisabled).toBe(true);
    expect(screen.getByText(TAKEN)).toBeOnTheScreen();
    expect(button('Log in')).toBeEnabled();
  });

  test('a double tap sends one request', async () => {
    const server = mockFetch(reply(201, tokens), problem(409, TAKEN));
    await type('Email', EMAIL);
    await type('Password', PASSWORD);
    await type('Confirm password', PASSWORD);
    const { onClick } = button('Sign up').props;
    // Both before the next render, which would disable the button.
    await act(async () => {
      onClick({});
      onClick({});
    });
    await expectHeading('Month');
    expect(server.requests()).toHaveLength(1);
  });
});

describe('Log in', () => {
  beforeEach(openLogIn);

  test('AC-AUTH-04: lands on the month view with the data this phone holds for the account', async () => {
    const db = openAccountDatabase(ACCOUNT_A);
    createExpense(db, {
      amount: { amountMinor: 50_000, currency: 'LKR' },
      category: 'TRANSPORT',
      date: '2026-12-24',
      note: 'Bus to Kandy',
    });
    db.closeSync();

    const server = mockFetch(reply(200, tokens));
    await logIn();
    await expectHeading('Month');
    expect(screen.getByText('Bus to Kandy')).toBeOnTheScreen();
    expect(server.requests()).toEqual([
      { path: '/v1/auth/login', body: { email: EMAIL, password: PASSWORD } },
    ]);
  });

  test('AC-AUTH-05: says the credentials are wrong, without saying which', async () => {
    mockFetch(wrongCredentials());
    await logIn('wrong horse');
    expect(await screen.findByText(WRONG)).toBeOnTheScreen();
    await expectHeading('Log in');
    expect(session.getState().status).toBe('signedOut');
  });

  test('AC-AUTH-06: says I am locked out, even with the correct password, until the server lets me in', async () => {
    mockFetch(wrongCredentials(), lockedOut(), lockedOut(), reply(200, tokens));
    await logIn('wrong horse');
    expect(await screen.findByText(WRONG)).toBeOnTheScreen();
    for (const password of ['wrong horse', PASSWORD]) {
      await logIn(password);
      expect(await screen.findByText(LOCKED)).toBeOnTheScreen();
      expect(screen.queryByText(WRONG)).toBeNull();
    }
    await logIn();
    await expectHeading('Month');
  });

  test('asks for missing fields without calling the server', async () => {
    const server = mockFetch();
    await press('Log in');
    expect(screen.getByText('Enter your email')).toBeOnTheScreen();
    expect(screen.getByText('Enter your password')).toBeOnTheScreen();
    expect(server.requests()).toEqual([]);
  });

  test.each([
    ['the app is too old (E17)', updateApp(), 'Please update Cents to keep syncing'],
    ['the connection is lost', new TypeError('Network request failed'), OFFLINE],
    ['the server fails', problem(500, 'An unexpected error occurred'), UNKNOWN],
    ['a proxy answers', new Response('<html>', { status: 429 }), UNKNOWN],
  ])('says so when %s', async (_, answer, message) => {
    mockFetch(answer);
    await logIn();
    expect(await screen.findByText(message)).toBeOnTheScreen();
  });

  test('says so when secure storage can’t be written', async () => {
    jest.mocked(SecureStore.setItem).mockImplementationOnce(() => {
      throw new Error('Keystore error');
    });
    mockFetch(reply(200, tokens));
    await logIn();
    expect(await screen.findByText(UNKNOWN)).toBeOnTheScreen();
    await expectHeading('Log in');
  });

  test('the button is disabled while a log in is pending', async () => {
    const slow = delayed();
    mockFetch(slow.response);
    await logIn();
    expect(button('Log in')).toBeDisabled();
    slow.answer(wrongCredentials());
    await settle();
    expect(await screen.findByText(WRONG)).toBeOnTheScreen();
    expect(button('Log in')).toBeEnabled();
  });

  test('an attempt that a later action overtook shows no error', async () => {
    const slow = delayed();
    mockFetch(slow.response);
    await logIn();
    await act(() => session.signOut());
    slow.answer(reply(200, tokens));
    await settle();
    expect(button('Log in')).toBeEnabled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(session.getState().status).toBe('signedOut');
  });

  test('the password leaves the mutation cache after a failure', async () => {
    const build = jest.spyOn(MutationCache.prototype, 'build');
    mockFetch(wrongCredentials());
    await logIn();
    expect(await screen.findByText(WRONG)).toBeOnTheScreen();
    await settle();
    expect(build).toHaveBeenCalledTimes(1);
    expect((build.mock.contexts[0] as MutationCache).getAll()).toEqual([]);
    build.mockRestore();
  });
});
