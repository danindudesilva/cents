import * as SecureStore from 'expo-secure-store';

import { NetworkError } from '../api/http';
import {
  ACCOUNT_A,
  ACCOUNT_B,
  mockFetch,
  problem,
  reply,
  signInAgain,
  tokensFor,
  updateApp,
} from '../api/testFixtures';
import { openAccountDatabase } from '../db/database';
import { createExpense } from '../db/expenses';
import type { ExpenseDetails } from '../domain/expense';
import { createSession, SessionExpiredError, type Session } from './session';
import { syncBlockedMessage } from './useSession';

const storedText = () => SecureStore.getItem('session') ?? '';

const first = tokensFor(ACCOUNT_A, 'first');
const second = tokensFor(ACCOUNT_A, 'second');
const third = tokensFor(ACCOUNT_A, 'third');

const PULL = '/v1/sync/pull';
const REFRESH = '/v1/auth/refresh';
const pull = (session: Session) => session.request('GET', PULL);
const pulledWith = ({ accessToken }: typeof first) => ({ path: PULL, token: accessToken });
const refreshedWith = ({ refreshToken }: typeof first) => ({
  path: REFRESH,
  body: { refreshToken },
});

function signedIn(): Session {
  const session = createSession();
  session.signIn(first);
  return session;
}

/** The app is closed and opened again: only secure storage is left. */
function reopened(): Session {
  signedIn();
  return createSession();
}

/** An answer that arrives when the test says so. */
function delayed() {
  let answer!: (response: Response | Error) => void;
  const response = new Promise<Response>((resolve, reject) => {
    answer = (result) => (result instanceof Error ? reject(result) : resolve(result));
  });
  return { response, answer };
}

/** Waits until this many requests have been sent, and gives up rather than hang. */
async function untilSent(server: ReturnType<typeof mockFetch>, count: number): Promise<void> {
  for (let turn = 0; server.requests().length < count; turn++) {
    if (turn === 100) {
      throw new Error(`Only ${server.requests().length} of ${count} requests were sent`);
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
}

beforeEach(() => SecureStore.setItem('session', 'null'));

test('a new install is signed out and sends nothing', async () => {
  const server = mockFetch();
  const session = createSession();
  expect(session.getState()).toEqual({ status: 'signedOut', updateRequired: false });
  await expect(pull(session)).rejects.toThrow(SessionExpiredError);
  expect(server.requests()).toEqual([]);
});

describe('AC-AUTH-07: staying signed in', () => {
  test('after a restart I am still signed in, and the first request refreshes the session', async () => {
    const session = reopened();
    expect(session.getState()).toMatchObject({ status: 'signedIn', accountId: ACCOUNT_A });

    const server = mockFetch(reply(200, second), reply(200, { cursor: 1 }));
    expect(await pull(session)).toEqual({ cursor: 1 });
    expect(server.requests()).toEqual([refreshedWith(first), pulledWith(second)]);
  });

  test.each([
    ['the connection is lost', new TypeError('Network request failed')],
    ['the server fails', problem(500, 'An unexpected error occurred')],
  ])(
    'if %s during a refresh, I stay signed in and the same token is retried',
    async (_, answer) => {
      const session = reopened();
      const server = mockFetch(answer, reply(200, second), reply(200, {}));

      await expect(pull(session)).rejects.toThrow();
      expect(session.getState().status).toBe('signedIn');
      await pull(session);
      expect(server.requests()).toEqual([
        refreshedWith(first),
        refreshedWith(first),
        pulledWith(second),
      ]);
    },
  );

  test('a lost connection reaches the caller as a NetworkError', async () => {
    mockFetch(new TypeError('Network request failed'));
    await expect(pull(reopened())).rejects.toThrow(NetworkError);
  });
});

describe('AC-AUTH-08: an expired session', () => {
  async function expired(): Promise<Session> {
    const session = reopened();
    mockFetch(signInAgain());
    await expect(pull(session)).rejects.toThrow(SessionExpiredError);
    return session;
  }

  test('says "Sign in to resume sync", also after a restart, and stops sending', async () => {
    for (const session of [await expired(), createSession()]) {
      const server = mockFetch();
      expect(session.getState()).toMatchObject({ status: 'expired', accountId: ACCOUNT_A });
      expect(syncBlockedMessage(session.getState())).toBe('Sign in to resume sync');
      await expect(pull(session)).rejects.toThrow(SessionExpiredError);
      expect(server.requests()).toEqual([]);
    }
  });

  test('keeps local data, and I can still record expenses', async () => {
    const expense: ExpenseDetails = {
      category: 'TRANSPORT',
      amount: { amountMinor: 50000, currency: 'LKR' },
      date: '2026-12-24',
      note: 'Bus',
    };
    const before = openAccountDatabase(ACCOUNT_A);
    createExpense(before, expense);
    before.closeSync();

    const state = (await expired()).getState();
    const db = openAccountDatabase(state.status === 'signedOut' ? '' : state.accountId);
    try {
      createExpense(db, expense);
      expect(db.getAllSync('SELECT id FROM expense')).toHaveLength(2);
      expect(db.getAllSync('SELECT change_id FROM change_queue')).toHaveLength(2);
    } finally {
      db.closeSync();
    }
  });

  test('ends when I sign in again', async () => {
    const session = await expired();
    session.signIn(second);
    expect(session.getState().status).toBe('signedIn');
    const server = mockFetch(reply(200, {}));
    await pull(session);
    expect(server.requests()).toEqual([pulledWith(second)]);
  });
});

describe('credentials', () => {
  test('the access token is never stored', async () => {
    const session = signedIn();
    mockFetch(signInAgain(), reply(200, second), reply(200, {}));
    await pull(session);

    expect(storedText()).toContain(second.refreshToken);
    expect(storedText()).not.toContain(first.refreshToken);
    for (const [, value] of jest.mocked(SecureStore.setItem).mock.calls) {
      expect(value).not.toContain(first.accessToken);
      expect(value).not.toContain(second.accessToken);
    }
  });

  test('signing out removes them', async () => {
    const session = signedIn();
    await session.signOut();
    expect(SecureStore.getItem('session')).toBeNull();
    expect(session.getState().status).toBe('signedOut');
    expect(createSession().getState().status).toBe('signedOut');
  });

  test('if secure storage can’t be read, I am asked to sign in', () => {
    signedIn();
    jest.mocked(SecureStore.getItem).mockImplementationOnce(() => {
      throw new Error('Keystore error');
    });
    expect(createSession().getState().status).toBe('signedOut');
  });
});

describe('401 on a request', () => {
  test('refreshes, retries with the new token, and rotates again next time', async () => {
    const session = signedIn();
    const server = mockFetch(
      signInAgain(),
      reply(200, second),
      reply(200, { cursor: 1 }),
      signInAgain(),
      reply(200, third),
      reply(200, { cursor: 2 }),
    );
    expect(await pull(session)).toEqual({ cursor: 1 });
    expect(await pull(session)).toEqual({ cursor: 2 });
    expect(server.requests()).toEqual([
      pulledWith(first),
      refreshedWith(first),
      pulledWith(second),
      pulledWith(second),
      refreshedWith(second),
      pulledWith(third),
    ]);
  });

  test('parallel requests share one refresh', async () => {
    const session = signedIn();
    const server = mockFetch(
      signInAgain(),
      signInAgain(),
      reply(200, second),
      reply(200, {}),
      reply(200, {}),
    );
    await Promise.all([pull(session), pull(session)]);
    expect(server.requests().filter(({ path }) => path === REFRESH)).toHaveLength(1);
  });

  test('a 401 that arrives after another request refreshed uses the new token', async () => {
    const session = signedIn();
    let answerSlowly!: (response: Response) => void;
    const slow = new Promise<Response>((resolve) => (answerSlowly = resolve));
    const server = mockFetch(
      slow,
      signInAgain(),
      reply(200, second),
      reply(200, {}),
      reply(200, {}),
    );
    const slowPull = pull(session);
    await pull(session);
    answerSlowly(signInAgain());
    await slowPull;
    expect(server.requests().filter(({ path }) => path === REFRESH)).toHaveLength(1);
    expect(server.requests().at(-1)).toEqual(pulledWith(second));
  });

  test('a refused retry does not end the session: the next request refreshes again', async () => {
    const session = signedIn();
    const server = mockFetch(
      signInAgain(),
      reply(200, second),
      signInAgain(),
      reply(200, third),
      reply(200, { cursor: 1 }),
    );
    await expect(pull(session)).rejects.toMatchObject({ status: 401 });
    expect(session.getState().status).toBe('signedIn');
    expect(storedText()).toContain(second.refreshToken);

    expect(await pull(session)).toEqual({ cursor: 1 });
    expect(server.requests().slice(3)).toEqual([refreshedWith(second), pulledWith(third)]);
  });

  test('if the session really was ended, the next refresh is refused and it expires', async () => {
    const session = signedIn();
    const server = mockFetch(signInAgain(), reply(200, second), signInAgain(), signInAgain());
    await expect(pull(session)).rejects.toMatchObject({ status: 401 });
    await expect(pull(session)).rejects.toThrow(SessionExpiredError);
    expect(session.getState().status).toBe('expired');
    expect(server.requests()).toHaveLength(4);
  });

  test('a retry with a token another request fetched, by then too old, keeps the session', async () => {
    const session = signedIn();
    const slow = delayed();
    mockFetch(slow.response, signInAgain(), reply(200, second), reply(200, {}), signInAgain());
    const paused = pull(session);
    await pull(session);
    slow.answer(signInAgain());
    await expect(paused).rejects.toMatchObject({ status: 401 });
    expect(session.getState().status).toBe('signedIn');
    expect(createSession().getState().status).toBe('signedIn');
  });

  test('parallel requests share a refused refresh, and the session expires once', async () => {
    const session = signedIn();
    const server = mockFetch(signInAgain(), signInAgain(), signInAgain());
    const seen = jest.fn();
    session.subscribe(seen);
    const results = await Promise.allSettled([pull(session), pull(session)]);
    expect(results).toEqual([
      { status: 'rejected', reason: expect.any(SessionExpiredError) },
      { status: 'rejected', reason: expect.any(SessionExpiredError) },
    ]);
    expect(session.getState().status).toBe('expired');
    expect(seen).toHaveBeenCalledTimes(1);
    expect(server.requests()).toHaveLength(3);
  });

  test('if the new token can’t be saved, the old one is used again', async () => {
    const session = reopened();
    jest.mocked(SecureStore.setItem).mockImplementationOnce(() => {
      throw new Error('Keystore error');
    });
    const server = mockFetch(reply(200, second), reply(200, third), reply(200, {}));
    await expect(pull(session)).rejects.toThrow('Keystore error');
    await pull(session);
    expect(server.requests()).toEqual([
      refreshedWith(first),
      refreshedWith(first),
      pulledWith(third),
    ]);
  });
});

describe('a refresh that finishes after the session changed', () => {
  test.each([
    ['succeeds', () => reply(200, second)],
    ['is refused', signInAgain],
  ])('and %s does not touch the new session', async (_, answer) => {
    const session = reopened();
    let finish!: (response: Response) => void;
    mockFetch(new Promise<Response>((resolve) => (finish = resolve)));
    const old = pull(session);
    await session.signOut();
    const other = tokensFor(ACCOUNT_B, 'other');
    session.signIn(other);
    finish(answer());

    await expect(old).rejects.toThrow(SessionExpiredError);
    expect(session.getState()).toMatchObject({ status: 'signedIn', accountId: ACCOUNT_B });
    expect(storedText()).toContain(other.refreshToken);
    const server = mockFetch(reply(200, {}));
    await pull(session);
    expect(server.requests()).toEqual([pulledWith(other)]);
  });
});

describe('426 (E17)', () => {
  test.each([
    ['a request', signedIn, [reply(200, {})]],
    ['a refresh', reopened, [reply(200, second), reply(200, {})]],
  ])('on %s asks for an update and keeps the session', async (_, open, afterwards) => {
    const session = open();
    const seen = jest.fn();
    session.subscribe(seen);
    mockFetch(updateApp(), ...afterwards);

    await expect(pull(session)).rejects.toMatchObject({ status: 426 });
    expect(session.getState()).toMatchObject({ status: 'signedIn', accountId: ACCOUNT_A });
    expect(syncBlockedMessage(session.getState())).toBe('Please update Cents to keep syncing');
    expect(storedText()).toContain(first.refreshToken);
    expect(seen).toHaveBeenCalledTimes(1);

    await pull(session);
    expect(syncBlockedMessage(session.getState())).toBeNull();
  });
});

describe('when secure storage can’t be written', () => {
  const failNextWrite = () =>
    jest.mocked(SecureStore.setItem).mockImplementationOnce(() => {
      throw new Error('Keystore error');
    });

  test('signing in fails and leaves me signed out', () => {
    const session = createSession();
    failNextWrite();
    expect(() => session.signIn(first)).toThrow('Keystore error');
    expect(session.getState().status).toBe('signedOut');
  });

  test('signing out fails, and I stay signed in, rather than coming back after a restart', async () => {
    const session = signedIn();
    jest.mocked(SecureStore.deleteItemAsync).mockRejectedValueOnce(new Error('Disk full'));
    await expect(session.signOut()).rejects.toThrow('Disk full');
    expect(session.getState()).toMatchObject({ status: 'signedIn', accountId: ACCOUNT_A });

    const server = mockFetch(reply(200, {}));
    await pull(session);
    expect(server.requests()).toEqual([pulledWith(first)]);
  });

  test('an expired session still stops syncing, and expires again after a restart', async () => {
    const session = reopened();
    failNextWrite();
    mockFetch(signInAgain());
    await expect(pull(session)).rejects.toThrow(SessionExpiredError);
    expect(session.getState().status).toBe('expired');

    const restarted = createSession();
    mockFetch(signInAgain());
    await expect(pull(restarted)).rejects.toThrow(SessionExpiredError);
    expect(restarted.getState().status).toBe('expired');
  });
});

describe('a request still running when the session changes', () => {
  const other = tokensFor(ACCOUNT_B, 'other');

  test.each([
    ['succeeds', () => reply(200, { rows: ['data of account A'] })],
    ['gets a 401', signInAgain],
  ])('that %s is dropped after an account switch', async (_, answer) => {
    const session = signedIn();
    const slow = delayed();
    const server = mockFetch(slow.response);
    const old = session.request('POST', '/v1/sync/push', { note: 'of account A' });
    await session.signOut();
    session.signIn(other);
    slow.answer(answer());

    await expect(old).rejects.toThrow(SessionExpiredError);
    // Above all, it is not sent again with account B's token.
    expect(server.requests()).toHaveLength(1);
    expect(session.getState()).toMatchObject({ status: 'signedIn', accountId: ACCOUNT_B });
  });

  test('is dropped when its retry succeeds after an account switch', async () => {
    const session = signedIn();
    const slow = delayed();
    const server = mockFetch(signInAgain(), reply(200, second), slow.response);
    const old = pull(session);
    await untilSent(server, 3);
    session.signIn(other);
    slow.answer(reply(200, { rows: ['data of account A'] }));
    await expect(old).rejects.toThrow(SessionExpiredError);
  });

  // Otherwise account A's failure would be reported as account B's.
  test.each([
    ['the request', 1, () => signedIn(), []],
    ['its retry', 3, () => signedIn(), [signInAgain(), reply(200, second)]],
    ['its refresh', 1, () => reopened(), []],
  ])(
    'reports an ended session when %s fails after an account switch',
    async (_, sent, open, before) => {
      for (const failure of [problem(500, 'Down'), new TypeError('Network request failed')]) {
        const session = open();
        const slow = delayed();
        const server = mockFetch(...before.map((answer) => answer.clone()), slow.response);
        const old = pull(session);
        await untilSent(server, sent);
        session.signIn(other);
        slow.answer(failure);
        await expect(old).rejects.toThrow(SessionExpiredError);
        expect(session.getState()).toMatchObject({ status: 'signedIn', accountId: ACCOUNT_B });
      }
    },
  );

  test('is dropped after signing out', async () => {
    const session = signedIn();
    const slow = delayed();
    mockFetch(slow.response);
    const old = pull(session);
    await session.signOut();
    slow.answer(reply(200, {}));
    await expect(old).rejects.toThrow(SessionExpiredError);
    expect(session.getState().status).toBe('signedOut');
  });

  test('does not make the new session wait for the old refresh', async () => {
    const session = signedIn();
    const slow = delayed();
    const next = tokensFor(ACCOUNT_B, 'next');
    const server = mockFetch(
      signInAgain(),
      slow.response,
      signInAgain(),
      reply(200, next),
      reply(200, { cursor: 5 }),
    );
    const old = pull(session);
    await untilSent(server, 2);
    session.signIn(other);
    expect(await pull(session)).toEqual({ cursor: 5 });
    expect(server.requests().slice(2)).toEqual([
      pulledWith(other),
      refreshedWith(other),
      pulledWith(next),
    ]);

    slow.answer(reply(200, second));
    await expect(old).rejects.toThrow(SessionExpiredError);
    expect(storedText()).toContain(next.refreshToken);
  });

  test('a refused retry keeps a newer token another request already fetched', async () => {
    const session = signedIn();
    const retry = delayed();
    const server = mockFetch(
      signInAgain(),
      reply(200, second),
      retry.response,
      signInAgain(),
      reply(200, third),
      reply(200, {}),
      reply(200, {}),
    );
    const one = pull(session);
    await untilSent(server, 3);
    await pull(session);
    retry.answer(signInAgain());
    await expect(one).rejects.toMatchObject({ status: 401 });

    await pull(session);
    expect(server.requests()).toHaveLength(7);
    expect(server.requests().at(-1)).toEqual(pulledWith(third));
  });

  test('a refused retry does not disturb a refresh another request started', async () => {
    const session = signedIn();
    const retry = delayed();
    const refresh = delayed();
    const server = mockFetch(
      signInAgain(),
      reply(200, second),
      retry.response,
      signInAgain(),
      refresh.response,
      reply(200, { cursor: 1 }),
    );
    const one = pull(session);
    await untilSent(server, 3);
    const two = pull(session);
    await untilSent(server, 5);
    retry.answer(signInAgain());
    await expect(one).rejects.toMatchObject({ status: 401 });
    refresh.answer(reply(200, third));
    expect(await two).toEqual({ cursor: 1 });

    expect(session.getState().status).toBe('signedIn');
    expect(storedText()).toContain(third.refreshToken);
  });
});

describe('failures that do not end the session', () => {
  test.each([
    ['a lost connection', new TypeError('Network request failed')],
    ['a server error', problem(500, 'An unexpected error occurred')],
    ['a 426', updateApp()],
  ])('%s on the retry after a refresh', async (_, answer) => {
    const session = signedIn();
    const server = mockFetch(signInAgain(), reply(200, second), answer, reply(200, {}));
    await expect(pull(session)).rejects.not.toThrow(SessionExpiredError);
    expect(session.getState().status).toBe('signedIn');
    await pull(session);
    expect(server.requests().at(-1)).toEqual(pulledWith(second));
  });

  test('a failed refresh shared by parallel requests fails them all, and the next one tries again', async () => {
    const session = reopened();
    const server = mockFetch(problem(500, 'Down'), reply(200, second), reply(200, { cursor: 1 }));
    const results = await Promise.allSettled([pull(session), pull(session)]);
    expect(results).toEqual([
      { status: 'rejected', reason: expect.objectContaining({ status: 500 }) },
      { status: 'rejected', reason: expect.objectContaining({ status: 500 }) },
    ]);
    expect(await pull(session)).toEqual({ cursor: 1 });
    expect(server.requests()).toEqual([
      refreshedWith(first),
      refreshedWith(first),
      pulledWith(second),
    ]);
  });
});

test('parallel requests after a restart share one refresh', async () => {
  const session = reopened();
  const server = mockFetch(reply(200, second), reply(200, {}), reply(200, {}));
  await Promise.all([pull(session), pull(session)]);
  expect(server.requests()).toEqual([refreshedWith(first), pulledWith(second), pulledWith(second)]);
});

test('any answer but a 426 shows the app version is accepted again', async () => {
  const session = signedIn();
  mockFetch(updateApp(), new TypeError('Network request failed'), problem(500, 'Down'));
  await expect(pull(session)).rejects.toThrow();
  await expect(pull(session)).rejects.toThrow(NetworkError);
  expect(session.getState().updateRequired).toBe(true);
  await expect(pull(session)).rejects.toMatchObject({ status: 500 });
  expect(session.getState().updateRequired).toBe(false);
});

describe('overlapping log ins and sign outs', () => {
  const other = tokensFor(ACCOUNT_B, 'other');
  const credentials = { email: 'a@example.com', password: 'correct horse' };
  const LOG_IN = '/v1/auth/login';

  test.each([
    ['before', true],
    ['after', false],
  ])('the last log in wins when the earlier one is answered %s it', async (_, earlierFirst) => {
    const session = createSession();
    const a = delayed();
    const b = delayed();
    mockFetch(a.response, b.response);
    const logInA = session.signInAt(LOG_IN, credentials);
    const logInB = session.signInAt(LOG_IN, credentials);
    const dropped = expect(logInA).rejects.toThrow(SessionExpiredError);
    if (earlierFirst) {
      a.answer(reply(200, first));
      await dropped;
      expect(session.getState().status).toBe('signedOut');
      b.answer(reply(200, other));
      await logInB;
    } else {
      b.answer(reply(200, other));
      await logInB;
      a.answer(reply(200, first));
      await dropped;
    }
    expect(session.getState()).toMatchObject({ status: 'signedIn', accountId: ACCOUNT_B });
    expect(storedText()).toContain(other.refreshToken);
  });

  test('signing out cancels a log in that is still waiting', async () => {
    const session = createSession();
    const slow = delayed();
    mockFetch(slow.response);
    const logIn = session.signInAt(LOG_IN, credentials);
    await session.signOut();
    slow.answer(reply(200, first));
    await expect(logIn).rejects.toThrow(SessionExpiredError);
    expect(session.getState().status).toBe('signedOut');
  });

  test('signing out twice at once deletes once, and a failure keeps me signed in', async () => {
    const session = signedIn();
    jest
      .mocked(SecureStore.deleteItemAsync)
      .mockClear()
      .mockRejectedValueOnce(new Error('Disk full'));
    const results = await Promise.allSettled([session.signOut(), session.signOut()]);
    expect(results.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledTimes(1);
    expect(session.getState()).toMatchObject({ status: 'signedIn', accountId: ACCOUNT_A });
    expect(storedText()).toContain(first.refreshToken);

    await session.signOut();
    expect(session.getState().status).toBe('signedOut');
    expect(SecureStore.getItem('session')).toBeNull();
  });

  test('a log in still works when the sign out it waited for fails', async () => {
    const session = signedIn();
    let failDelete!: (error: Error) => void;
    jest
      .mocked(SecureStore.deleteItemAsync)
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (failDelete = reject)));
    const signOut = expect(session.signOut()).rejects.toThrow('Disk full');
    const server = mockFetch(reply(200, other));
    const logIn = session.signInAt(LOG_IN, credentials);
    await untilSent(server, 1);
    // Let the log in be answered first, so that it is waiting for the sign out.
    await new Promise((resolve) => setImmediate(resolve));
    failDelete(new Error('Disk full'));
    await Promise.all([signOut, logIn]);
    expect(session.getState()).toMatchObject({ status: 'signedIn', accountId: ACCOUNT_B });
    expect(storedText()).toContain(other.refreshToken);
  });

  test('a log in waits for a sign out to finish, so its token is not deleted', async () => {
    const session = signedIn();
    let finishDelete!: () => void;
    jest.mocked(SecureStore.deleteItemAsync).mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (finishDelete = resolve));
      SecureStore.setItem('session', 'null');
    });
    const signOut = session.signOut();
    await expect(pull(session)).rejects.toThrow(SessionExpiredError);
    const server = mockFetch(reply(200, other));
    const logIn = session.signInAt(LOG_IN, credentials);
    await untilSent(server, 1);
    // Time for the log in to go wrong if it did not wait.
    await new Promise((resolve) => setImmediate(resolve));
    finishDelete();
    await Promise.all([signOut, logIn]);
    expect(session.getState()).toMatchObject({ status: 'signedIn', accountId: ACCOUNT_B });
    expect(storedText()).toContain(other.refreshToken);
  });
});
