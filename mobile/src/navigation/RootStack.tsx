import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { AccountDatabaseProvider } from '../db/AccountDatabase';
import { LogInScreen } from '../screens/auth/LogInScreen';
import { SignUpScreen } from '../screens/auth/SignUpScreen';
import { BudgetsScreen } from '../screens/BudgetsScreen';
import { ExpenseFormScreen } from '../screens/expense/ExpenseFormScreen';
import { MonthScreen } from '../screens/month/MonthScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { useSession } from '../session/useSession';
import { SyncProvider } from '../sync/SyncProvider';
import type { RootStackParamList } from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();

// The screens draw their own heading, so the header shows only the back button.
const screenOptions = { title: '' };

/** Follows the session: logging in or out swaps the screens, so Back can't cross over. */
export function RootStack() {
  const state = useSession();
  if (state.status === 'signedOut') {
    return (
      <Stack.Navigator screenOptions={screenOptions}>
        <Stack.Screen name="LogIn" component={LogInScreen} />
        <Stack.Screen name="SignUp" component={SignUpScreen} />
      </Stack.Navigator>
    );
  }
  // An expired session still opens the month view, because local data stays usable (AC-AUTH-08).
  return (
    <AccountDatabaseProvider accountId={state.accountId}>
      <SyncProvider accountId={state.accountId}>
        <Stack.Navigator screenOptions={screenOptions}>
          <Stack.Screen name="Month" component={MonthScreen} />
          <Stack.Screen name="ExpenseForm" component={ExpenseFormScreen} />
          <Stack.Screen name="Budgets" component={BudgetsScreen} />
          <Stack.Screen name="Settings" component={SettingsScreen} />
        </Stack.Navigator>
      </SyncProvider>
    </AccountDatabaseProvider>
  );
}
