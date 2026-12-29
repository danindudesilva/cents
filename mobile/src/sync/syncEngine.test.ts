import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';
import { AppState } from 'react-native';

import { ApiError, NetworkError } from '../api/http';
import { ACCOUNT_A, ACCOUNT_B, tokensFor } from '../api/testFixtures';
import { createExpense, updateExpense } from '../db/expenses';
import { migrate } from '../db/migrations';
import type { Refusal } from '../db/refusals';
import { expenseAmount } from '../domain/money';
import { createSession, type Session } from '../session/session';
import { createFakeServer } from './fakeServer';
import { createSyncEngine, type SyncEngine } from './syncEngine';
import { mockConnection, serveFetch } from './testFixtures';

const appStateListeners = new Set<(state: string) => void>();
jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
  appStateListeners.add(listener as never);
  return { remove: () => appStateListeners.delete(listener as never) } as never;
});

const SECOND = 1000;
const MINUTE = 60 * SECOND;

let db: SQLiteDatabase;
let server: ReturnType<typeof createFakeServer>;
let auth: ReturnType<typeof serveFetch>;
let connection: ReturnType<typeof mockConnection>;
let session: Session;
let engine: SyncEngine;
let stop: () => void;

beforeEach(() => {
  jest.useFakeTimers();
  db = openDatabaseSync(':memory:');
  migrate(db);
  server = createFakeServer();
  auth = serveFetch(server);
  connection = mockConnection();
  session = createSession();
  session.signIn(tokensFor(ACCOUNT_A, 'first'));
  engine = createSyncEngine(db, ACCOUNT_A, session);
  stop = engine.start();
});

afterEach(() => {
  stop();
  db.closeSync();
  jest.useRealTimers();
});

const add = (date = '2026-12-24') =>
  createExpense(db, {
    amount: expenseAmount(500, 'LKR'),
    category: 'TRANSPORT',
    date: date as never,
    note: '',
  });
const wait = (ms = 0) => jest.advanceTimersByTimeAsync(ms);
const queued = () => db.getFirstSync<{ n: number }>('SELECT COUNT(*) AS n FROM change_queue')!.n;
const inFlight = () =>
  db.getFirstSync<{ n: number }>('SELECT COUNT(*) AS n FROM change_queue WHERE in_flight = 1')!.n;
const status = () => engine.getState().status;
const fail = (error: Error) => () => {
  throw error;
};

async function goOnline() {
  connection.set(true);
  await wait();
  server.requests.length = 0;
}

describe('triggers', () => {
  test('opening the app syncs, once the phone reports a connection', async () => {
    add();
    await wait();
    expect(server.requests).toEqual([]);
    connection.set(true);
    await wait();
    expect(queued()).toBe(0);
    expect(status()).toBe('idle');
  });

  test('a connection the phone isn’t sure about counts', async () => {
    connection.set(null);
    await wait();
    expect(server.requests).toHaveLength(1);
  });

  test('AC-EXP-06: the connection coming back syncs, and other news about it doesn’t', async () => {
    await goOnline();
    connection.set(true);
    await wait();
    expect(server.requests).toEqual([]);
    connection.set(false);
    add();
    connection.set(true);
    await wait();
    expect(queued()).toBe(0);
  });

  test('AC-EXP-06: so does the internet coming back on the same Wi-Fi', async () => {
    await goOnline();
    server.before = fail(new NetworkError('down'));
    connection.set(true, false);
    add();
    // The phone's report can be wrong, so it still tries.
    engine.changed();
    await wait();
    expect(server.requests).toHaveLength(1);
    await wait(MINUTE);
    server.requests.length = 0;

    server.before = () => {};
    // Not known yet, which happens in between.
    connection.set(true, null);
    await wait();
    expect(server.requests).toEqual([]);
    connection.set(true, true);
    await wait();
    expect(queued()).toBe(0);
  });

  test('a change syncs at once while online, and waits while offline', async () => {
    add();
    engine.changed();
    await wait(10 * MINUTE);
    expect(server.requests).toEqual([]);
    // Not sent, so later edits still merge into it (AC-EXP-13).
    expect(inFlight()).toBe(0);

    await goOnline();
    add();
    engine.changed();
    await wait();
    expect(queued()).toBe(0);
  });

  test('returning to the app syncs, and leaving it doesn’t', async () => {
    await goOnline();
    appStateListeners.forEach((listener) => listener('background'));
    await wait();
    expect(server.requests).toEqual([]);
    appStateListeners.forEach((listener) => listener('active'));
    await wait();
    expect(server.requests).toHaveLength(1);
  });

  test('Sync now tries even if the phone reports no connection', async () => {
    add();
    engine.syncNow();
    expect(status()).toBe('syncing');
    await wait();
    expect(status()).toBe('idle');
    expect(queued()).toBe(0);
  });

  test('during a sync, they lead to one more after it, never two at once', async () => {
    let running = 0;
    let most = 0;
    server.before = () => {
      most = Math.max(most, ++running);
    };
    server.after = ({ path }) => {
      running--;
      if (path.endsWith('/pull')) {
        // The first pull is on its way.
        add();
        engine.changed();
        engine.syncNow();
      }
    };
    connection.set(true);
    await wait();
    expect(most).toBe(1);
    expect(server.requests.map(({ path }) => path)).toEqual([
      '/v1/sync/pull',
      '/v1/sync/push',
      '/v1/sync/pull?cursor=0',
    ]);
    expect(queued()).toBe(0);
  });
});

describe('AC-SET-03: a failed sync', () => {
  test.each([
    ['no connection', new NetworkError('down')],
    ['a server error', new ApiError(500, undefined, [])],
    // The session may still be good (ADR-003).
    ['401 even after a refresh', new ApiError(401, undefined, [])],
  ])('%s: says so, keeps the changes and tries again', async (_, error) => {
    add();
    server.before = fail(error);
    connection.set(true);
    await wait();
    expect(status()).toBe('failed');
    expect(queued()).toBe(1);

    server.before = () => {};
    await wait(5 * SECOND);
    expect(status()).toBe('idle');
    expect(queued()).toBe(0);
    expect(server.liveExpenses()).toHaveLength(1);
  });

  test('waits longer each time, up to 5 minutes, and starts over after a success', async () => {
    server.before = fail(new NetworkError('down'));
    await goOnline();
    server.requests.length = 0;
    for (const seconds of [5, 10, 20, 40, 80, 160, 300, 300]) {
      await wait(seconds * SECOND - 1);
      expect(server.requests).toEqual([]);
      await wait(1);
      expect(server.requests).toHaveLength(1);
      server.requests.length = 0;
    }

    server.before = () => {};
    await wait(5 * MINUTE);
    expect(status()).toBe('idle');
    server.before = fail(new NetworkError('down'));
    engine.syncNow();
    await wait();
    server.requests.length = 0;
    await wait(5 * SECOND);
    expect(server.requests).toHaveLength(1);
  });

  test('changes saved meanwhile are tried at once, and don’t make the wait longer', async () => {
    server.before = fail(new NetworkError('down'));
    await goOnline();
    for (let i = 0; i < 6; i++) {
      add();
      engine.changed();
      await wait();
    }
    expect(server.requests).toHaveLength(6);
    await wait(5 * SECOND - 1);
    expect(server.requests).toHaveLength(6);
    await wait(1);
    expect(server.requests).toHaveLength(7);
  });

  test.each([
    [
      'the connection comes back',
      () => {
        connection.set(false);
        connection.set(true);
      },
    ],
    [
      'the internet comes back',
      () => {
        connection.set(true, false);
        connection.set(true);
      },
    ],
    ['I return to the app', () => appStateListeners.forEach((listener) => listener('active'))],
    ['I tap Sync now', () => engine.syncNow()],
  ])('the wait starts over at 5 s when %s', async (_, trigger) => {
    server.before = fail(new NetworkError('down'));
    await goOnline();
    await wait(10 * MINUTE);
    server.requests.length = 0;
    trigger();
    await wait();
    expect(server.requests).toHaveLength(1);
    await wait(5 * SECOND);
    expect(server.requests).toHaveLength(2);
  });

  test('doesn’t retry while offline, but does on reconnect', async () => {
    server.before = fail(new NetworkError('down'));
    await goOnline();
    connection.set(false);
    await wait(10 * MINUTE);
    expect(server.requests).toEqual([]);
    expect(status()).toBe('failed');
    server.before = () => {};
    connection.set(true);
    await wait();
    expect(status()).toBe('idle');
  });
});

test('E17: an app that is too old keeps its changes, and doesn’t keep asking', async () => {
  add();
  server.before = fail(new ApiError(426, undefined, []));
  connection.set(true);
  await wait();
  expect(session.getState().updateRequired).toBe(true);
  expect(status()).toBe('idle');
  server.requests.length = 0;
  await wait(10 * MINUTE);
  expect(server.requests).toEqual([]);
  expect(queued()).toBe(1);
});

describe('AC-AUTH-09: the session ends', () => {
  async function endSession() {
    server.before = fail(new ApiError(401, undefined, []));
    auth.refuseRefresh = true;
    await goOnline();
    expect(session.getState().status).toBe('expired');
    server.before = () => {};
  }

  test('during a push: sync pauses and keeps the change', async () => {
    add();
    await endSession();
    expect(status()).toBe('idle');
    await wait(10 * MINUTE);
    expect(server.requests).toEqual([]);
    expect(queued()).toBe(1);
  });

  test('later changes wait, and are not marked as sent', async () => {
    await endSession();
    add();
    engine.changed();
    engine.syncNow();
    await wait(10 * MINUTE);
    expect(server.requests).toEqual([]);
    expect(queued()).toBe(1);
    expect(inFlight()).toBe(0);
  });

  test('signing in to the same account sends everything', async () => {
    add();
    await endSession();
    add();
    session.signIn(tokensFor(ACCOUNT_A, 'second'));
    await wait();
    expect(queued()).toBe(0);
    expect(server.liveExpenses()).toHaveLength(2);
  });
});

describe('AC-SET-06: leaving the account during a sync', () => {
  /** Runs `action` once the server has handled the push, before its answer arrives. */
  async function duringPush(action: () => void) {
    add();
    server.after = action;
    connection.set(true);
    await wait();
  }

  test('signing in to another account: nothing is saved, and its session isn’t used', async () => {
    await duringPush(() => {
      server.after = () => {};
      stop();
      session.signIn(tokensFor(ACCOUNT_B, 'other'));
    });
    await wait(10 * MINUTE);
    expect(queued()).toBe(1);
    expect(server.requests).toHaveLength(1);
  });

  test('signing in to another account after the session ended sends nothing to it', async () => {
    add();
    server.before = fail(new ApiError(401, undefined, []));
    auth.refuseRefresh = true;
    await goOnline();
    server.before = () => {};
    // As in the app, the engine is stopped only after the session has changed.
    session.signIn(tokensFor(ACCOUNT_B, 'other'));
    engine.changed();
    engine.syncNow();
    await wait(10 * MINUTE);
    expect(server.requests).toEqual([]);
    expect(queued()).toBe(1);
  });

  test('stopping: a late answer never reaches the database, which is closed by then', async () => {
    await duringPush(() => stop());
    await wait(10 * MINUTE);
    expect(server.requests).toHaveLength(1);
    expect(queued()).toBe(1);
    expect(connection.listeners.size + appStateListeners.size).toBe(0);
  });

  test('stopping after a failure stops the retries', async () => {
    server.before = fail(new NetworkError('down'));
    await goOnline();
    server.requests.length = 0;
    stop();
    expect(jest.getTimerCount()).toBe(0);
    await wait(10 * MINUTE);
    expect(server.requests).toEqual([]);
  });
});

test('signing in again during a sync leads to another one', async () => {
  add();
  server.before = () => {
    server.before = () => {};
    session.signIn(tokensFor(ACCOUNT_A, 'again'));
  };
  connection.set(true);
  await wait();
  expect(status()).toBe('failed');
  await wait(5 * SECOND);
  expect(status()).toBe('idle');
  expect(queued()).toBe(0);
});

test('a listener that throws doesn’t stop later syncs', async () => {
  let throws = true;
  engine.subscribe(() => {
    if (throws) {
      throws = false;
      throw new Error('broken listener');
    }
  });
  add();
  connection.set(true);
  await wait();
  expect(status()).toBe('failed');
  await wait(5 * SECOND);
  expect(status()).toBe('idle');
  expect(queued()).toBe(0);
});

describe('listeners', () => {
  test('hear of each status, and of saved data', async () => {
    const seen: string[] = [];
    const unsubscribe = engine.subscribe(() => seen.push(status()));
    add();
    connection.set(true);
    await wait();
    // Started, push saved, page saved, done.
    expect(seen).toEqual(['syncing', 'syncing', 'syncing', 'idle']);
    unsubscribe();
    engine.syncNow();
    await wait();
    expect(seen).toHaveLength(4);
  });

  test('hear of each refusal, after the row was restored', async () => {
    const seen: Refusal[] = [];
    const unsubscribe = engine.onRefused((refusal) => {
      expect(queued()).toBe(0);
      seen.push(refusal);
    });
    const id = add('2027-01-05');
    connection.set(true);
    await wait();
    expect(seen).toMatchObject([{ outcome: 'rejected', change: { recordId: id } }]);
    unsubscribe();
    add('2027-01-05');
    engine.changed();
    await wait();
    expect(seen).toHaveLength(1);
  });
});

test('SPEC §7: 100 changes sync within 15 s at 1 Mbps and 300 ms latency', async () => {
  const ids = Array.from({ length: 100 }, () => add());
  ids.forEach((id) =>
    updateExpense(db, id, {
      amount: expenseAmount(1_000_000_000, 'LKR'),
      category: 'TRANSPORT',
      date: '2026-12-24',
      note: 'x'.repeat(200),
    }),
  );
  // Opening the app also refreshes the session.
  session = createSession();
  stop();
  engine = createSyncEngine(db, ACCOUNT_A, session);
  stop = engine.start();

  const instant = global.fetch;
  let bytes = 0;
  let requests = 0;
  global.fetch = (async (url: string, init: RequestInit) => {
    const response = await instant(url, init);
    const size = String(init.body ?? '').length + (await response.text()).length;
    requests++;
    bytes += size;
    // 1 Mbps is 125 bytes per ms.
    await new Promise((done) => setTimeout(done, 300 + size / 125));
    return response;
  }) as typeof fetch;

  const started = Date.now();
  let finished = 0;
  engine.subscribe(() => {
    if (status() === 'idle') {
      finished = Date.now();
    }
  });
  connection.set(true);
  await wait(MINUTE);
  expect(queued()).toBe(0);
  // Refresh, push and pull.
  expect(requests).toBe(3);
  expect(bytes).toBeGreaterThan(60_000);
  // Leaves 5 s for connecting, headers and the server's own time, which this doesn't simulate.
  expect(finished - started).toBeGreaterThan(900);
  expect(finished - started).toBeLessThan(10 * SECOND);
});
