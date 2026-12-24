import type { RootStackScreenProps } from '../navigation/types';
import { PlaceholderScreen } from './PlaceholderScreen';

export function LogInScreen({ navigation }: RootStackScreenProps<'LogIn'>) {
  return (
    <PlaceholderScreen
      title="Log in"
      links={[
        // No authentication yet: T18 (#41) replaces this.
        { label: 'Log in', onPress: () => navigation.replace('Month') },
        { label: 'Sign up', onPress: () => navigation.navigate('SignUp') },
      ]}
    />
  );
}
