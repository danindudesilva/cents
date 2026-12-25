import { validateLogIn, validateSignUp, type SignUpForm } from './credentials';

const form: SignUpForm = {
  email: 'a@example.com',
  password: 'correct horse',
  confirmation: 'correct horse',
};

const signUp = (changes: Partial<SignUpForm>) => validateSignUp({ ...form, ...changes });
const signUpWith = (password: string) => signUp({ password, confirmation: password });

describe('sign up', () => {
  test('AC-AUTH-01: trims the email but never the password', () => {
    const password = '  correct horse  ';
    expect(signUp({ email: ' A@example.com ', password, confirmation: password })).toEqual({
      credentials: { email: 'A@example.com', password },
    });
  });

  test.each([
    ['10 characters', 'x'.repeat(10)],
    ['128 characters', 'x'.repeat(128)],
    ['128 emoji', '😀'.repeat(128)],
  ])('AC-AUTH-01: accepts a password of %s', (_, password) => {
    expect(signUpWith(password)).toHaveProperty('credentials.password', password);
  });

  test.each([
    ['', 'Use at least 10 characters'],
    ['x'.repeat(9), 'Use at least 10 characters'],
    // 10 UTF-16 units, but the server counts 5 characters.
    ['😀'.repeat(5), 'Use at least 10 characters'],
    ['x'.repeat(129), 'Use at most 128 characters'],
    // Log in refuses these, so the account would be lost (#84).
    [' '.repeat(10), 'Use more than just spaces'],
    [' '.repeat(9), 'Use at least 10 characters'],
  ])('AC-AUTH-03: refuses the password "%s"', (password, message) => {
    expect(signUpWith(password)).toEqual({ errors: { password: message } });
  });

  test.each(['correct horsf', 'correct horse ', ''])(
    'AC-AUTH-03: refuses the confirmation "%s"',
    (confirmation) => {
      expect(signUp({ confirmation })).toEqual({
        errors: { confirmation: "Passwords don't match" },
      });
    },
  );

  test.each(['', '  ', 'a', 'a@', '@example.com', 'a b@example.com', `${'x'.repeat(250)}@x.lk`])(
    'refuses the email "%s"',
    (email) => {
      expect(signUp({ email })).toEqual({ errors: { email: 'Enter a valid email address' } });
    },
  );

  test('reports every invalid field at once', () => {
    expect(signUp({ email: '', password: 'short' })).toEqual({
      errors: {
        email: 'Enter a valid email address',
        password: 'Use at least 10 characters',
        confirmation: "Passwords don't match",
      },
    });
  });
});

describe('log in', () => {
  test('trims the email but never the password, and does not judge its length', () => {
    expect(validateLogIn({ email: ' a@example.com ', password: ' short ' })).toEqual({
      credentials: { email: 'a@example.com', password: ' short ' },
    });
  });

  test.each(['', '   '])('asks for an email and password left as "%s"', (blank) => {
    expect(validateLogIn({ email: blank, password: blank })).toEqual({
      errors: { email: 'Enter your email', password: 'Enter your password' },
    });
  });
});
