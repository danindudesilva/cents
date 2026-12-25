import { useLogIn } from '../../api/auth';
import { validateLogIn } from '../../domain/credentials';
import type { RootStackScreenProps } from '../../navigation/types';
import { AuthForm } from './AuthForm';

export function LogInScreen({ navigation }: RootStackScreenProps<'LogIn'>) {
  return (
    <AuthForm
      title="Log in"
      auth={useLogIn()}
      validate={validateLogIn}
      link={{ label: 'Sign up', onPress: () => navigation.navigate('SignUp') }}
    />
  );
}
