import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import type { ExpenseDetails } from '../domain/expense';

export type RootStackParamList = {
  LogIn: undefined;
  SignUp: undefined;
  Month: undefined;
  /** Without an expenseId the form adds an expense, filled from `draft`; with one it edits that expense. */
  ExpenseForm: { expenseId?: string; draft?: ExpenseDetails };
  Budgets: undefined;
  Settings: undefined;
};

export type RootStackScreenProps<Route extends keyof RootStackParamList> = NativeStackScreenProps<
  RootStackParamList,
  Route
>;
