import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { BudgetsScreen } from '../screens/BudgetsScreen';
import { ExpenseFormScreen } from '../screens/ExpenseFormScreen';
import { LogInScreen } from '../screens/LogInScreen';
import { MonthScreen } from '../screens/MonthScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { SignUpScreen } from '../screens/SignUpScreen';
import { session } from '../session/session';
import type { RootStackParamList } from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();

export function RootStack() {
  // An expired session still opens the month view, because local data stays usable (AC-AUTH-08).
  const firstScreen = session.getState().status === 'signedOut' ? 'LogIn' : 'Month';
  return (
    // Placeholder screens draw their own heading, so the header shows only the back button.
    <Stack.Navigator initialRouteName={firstScreen} screenOptions={{ title: '' }}>
      <Stack.Screen name="LogIn" component={LogInScreen} />
      <Stack.Screen name="SignUp" component={SignUpScreen} />
      <Stack.Screen name="Month" component={MonthScreen} />
      <Stack.Screen name="ExpenseForm" component={ExpenseFormScreen} />
      <Stack.Screen name="Budgets" component={BudgetsScreen} />
      <Stack.Screen name="Settings" component={SettingsScreen} />
    </Stack.Navigator>
  );
}
