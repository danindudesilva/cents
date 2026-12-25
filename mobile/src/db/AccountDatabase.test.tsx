import { render, screen } from '@testing-library/react-native';
import type { SQLiteDatabase } from 'expo-sqlite';
import { useEffect } from 'react';
import { Text } from 'react-native';

import { ACCOUNT_A, ACCOUNT_B } from '../api/testFixtures';
import { AccountDatabaseProvider, useAccountDatabase } from './AccountDatabase';
import { openAccountDatabase } from './database';

let seen: SQLiteDatabase;

function Notes() {
  const db = useAccountDatabase();
  useEffect(() => {
    seen = db;
  }, [db]);
  const notes = db.getAllSync<{ note: string }>('SELECT note FROM expense');
  return <Text>{`Notes: ${notes.map(({ note }) => note).join()}`}</Text>;
}

const app = (accountId: string) => (
  <AccountDatabaseProvider accountId={accountId}>
    <Notes />
  </AccountDatabaseProvider>
);

const isOpen = (db: SQLiteDatabase) => {
  try {
    db.getFirstSync('SELECT 1');
    return true;
  } catch {
    return false;
  }
};

beforeAll(() => {
  const db = openAccountDatabase(ACCOUNT_A);
  db.runSync(
    `INSERT INTO expense (id, category_code, amount_minor, currency, expense_date, note)
     VALUES ('expense-1', 'TRANSPORT', 50000, 'LKR', '2026-12-24', 'Bus')`,
  );
  db.closeSync();
});

test('gives screens the account’s database, and closes it when they go', async () => {
  const { unmount } = await render(app(ACCOUNT_A));
  expect(screen.getByText('Notes: Bus')).toBeOnTheScreen();
  expect(isOpen(seen)).toBe(true);
  await unmount();
  expect(isOpen(seen)).toBe(false);
});

test('AC-SET-06: a change of account closes the first database and shows none of its data', async () => {
  const { rerender } = await render(app(ACCOUNT_A));
  const first = seen;
  await rerender(app(ACCOUNT_B));
  expect(screen.getByText('Notes: ')).toBeOnTheScreen();
  expect(isOpen(first)).toBe(false);
  expect(isOpen(seen)).toBe(true);
});

test('can’t be used without a signed-in account', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  await expect(render(<Notes />)).rejects.toThrow('No account database is open');
  log.mockRestore();
});
