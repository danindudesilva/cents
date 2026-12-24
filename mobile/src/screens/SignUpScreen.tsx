import type { RootStackScreenProps } from '../navigation/types';
import { PlaceholderScreen } from './PlaceholderScreen';

export function SignUpScreen({ navigation }: RootStackScreenProps<'SignUp'>) {
  return (
    <PlaceholderScreen
      title="Sign up"
      links={[{ label: 'Log in', onPress: () => navigation.popTo('LogIn') }]}
    />
  );
}
