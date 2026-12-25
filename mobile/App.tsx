import { NavigationContainer } from '@react-navigation/native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import { KeyboardAvoidingView, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { RootStack } from './src/navigation/RootStack';

const queryClient = new QueryClient();

export default function App() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        {/* Android draws the keyboard over the app. Out here, it needs no offset for the header. */}
        <KeyboardAvoidingView testID="above-keyboard" behavior="padding" style={styles.app}>
          <NavigationContainer>
            <RootStack />
          </NavigationContainer>
        </KeyboardAvoidingView>
      </QueryClientProvider>
      <StatusBar style="dark" />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({ app: { flex: 1 } });
