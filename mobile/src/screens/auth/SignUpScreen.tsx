import { useSignUp } from '../../api/auth';
import { validateSignUp } from '../../domain/credentials';
import type { RootStackScreenProps } from '../../navigation/types';
import { AuthForm } from './AuthForm';

export function SignUpScreen({ navigation }: RootStackScreenProps<'SignUp'>) {
  return (
    <AuthForm
      title="Sign up"
      auth={useSignUp()}
      validate={validateSignUp}
      newPassword
      link={{ label: 'Log in', onPress: () => navigation.popTo('LogIn') }}
    />
  );
}
