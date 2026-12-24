import type { RootStackScreenProps } from '../navigation/types';
import { PlaceholderScreen } from './PlaceholderScreen';

export function MonthScreen({ navigation }: RootStackScreenProps<'Month'>) {
  return (
    <PlaceholderScreen
      title="Month"
      links={[
        { label: 'Add expense', onPress: () => navigation.navigate('ExpenseForm', {}) },
        {
          label: 'Edit expense',
          onPress: () => navigation.navigate('ExpenseForm', { expenseId: 'placeholder' }),
        },
        { label: 'Budgets', onPress: () => navigation.navigate('Budgets') },
        { label: 'Settings', onPress: () => navigation.navigate('Settings') },
      ]}
    />
  );
}
