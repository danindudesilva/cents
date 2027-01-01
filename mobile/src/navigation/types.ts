import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import type { ExpenseDetails } from '../domain/expense';

export type RootStackParamList = {
  LogIn: undefined;
  SignUp: undefined;
  Month: undefined;
  /**
   * Without an expenseId the form adds an expense; with one it edits that expense. `draft` is a rejected
   * expense to add again, and saving it removes the refusal.
   */
  ExpenseForm: { expenseId?: string; draft?: ExpenseDetails; refusalId?: number };
  Budgets: undefined;
  Settings: undefined;
};

export type RootStackScreenProps<Route extends keyof RootStackParamList> = NativeStackScreenProps<
  RootStackParamList,
  Route
>;
