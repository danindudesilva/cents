import type { NativeStackScreenProps } from '@react-navigation/native-stack';

export type RootStackParamList = {
  LogIn: undefined;
  SignUp: undefined;
  Month: undefined;
  /** Without an expenseId the form adds an expense; with one it edits that expense. */
  ExpenseForm: { expenseId?: string };
  Budgets: undefined;
  Settings: undefined;
};

export type RootStackScreenProps<Route extends keyof RootStackParamList> = NativeStackScreenProps<
  RootStackParamList,
  Route
>;
