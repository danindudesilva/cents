import { useIsFocused } from '@react-navigation/native';

import { useAccountDatabase } from '../db/AccountDatabase';
import { getExpense } from '../db/expenses';
import { categoryLabel } from '../domain/categories';
import { formatDate } from '../domain/dates';
import { formatMoney } from '../domain/money';
import type { RootStackScreenProps } from '../navigation/types';
import { PlaceholderScreen } from './PlaceholderScreen';

/** Lists every expense, only so that they can be opened, until #43 builds the month view. */
export function MonthScreen({ navigation }: RootStackScreenProps<'Month'>) {
  const db = useAccountDatabase();
  // Renders again, and so reads again, on return from the form.
  useIsFocused();
  const expenses = db
    .getAllSync<{ id: string }>('SELECT id FROM expense ORDER BY expense_date DESC')
    .map(({ id }) => ({ id, ...getExpense(db, id)! }));

  return (
    <PlaceholderScreen
      title="Month"
      links={[
        { label: 'Add expense', onPress: () => navigation.navigate('ExpenseForm', {}) },
        { label: 'Budgets', onPress: () => navigation.navigate('Budgets') },
        { label: 'Settings', onPress: () => navigation.navigate('Settings') },
        ...expenses.map(({ id, amount, category, date }) => ({
          label: `Edit ${categoryLabel(category)} ${formatMoney(amount)} on ${formatDate(date)}`,
          onPress: () => navigation.navigate('ExpenseForm', { expenseId: id }),
        })),
      ]}
    />
  );
}
