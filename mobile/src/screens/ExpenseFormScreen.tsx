import type { RootStackScreenProps } from '../navigation/types';
import { PlaceholderScreen } from './PlaceholderScreen';

export function ExpenseFormScreen({ route }: RootStackScreenProps<'ExpenseForm'>) {
  return <PlaceholderScreen title={route.params.expenseId ? 'Edit expense' : 'Add expense'} />;
}
