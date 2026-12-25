import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';

import type { useLogIn } from '../../api/auth';
import type { CredentialErrors, CredentialsResult, SignUpForm } from '../../domain/credentials';
import { errorMessage } from './errorMessage';
import { ErrorText, FormField } from '../FormField';

type Props = {
  /** The heading and the button. */
  title: string;
  auth: ReturnType<typeof useLogIn>;
  validate: (form: SignUpForm) => CredentialsResult;
  /** Asks for a new password, twice, instead of the current one. */
  newPassword?: boolean;
  link: { label: string; onPress: () => void };
};

/** The Log in and Sign up form. On success the session changes, and RootStack shows the month view. */
export function AuthForm({ title, auth, validate, newPassword = false, link }: Props) {
  const [form, setForm] = useState<SignUpForm>({ email: '', password: '', confirmation: '' });
  const [errors, setErrors] = useState<CredentialErrors & { form?: string }>({});
  // isPending disables the button only after a render, which a quick second tap can beat.
  const sending = useRef(false);

  const edit = (field: keyof SignUpForm) => (text: string) =>
    setForm((current) => ({ ...current, [field]: text }));

  async function submit() {
    if (sending.current) {
      return;
    }
    const result = validate(form);
    if ('errors' in result) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    sending.current = true;
    try {
      await auth.mutateAsync(result.credentials);
    } catch (error) {
      setErrors(errorMessage(error));
    }
    sending.current = false;
    // TanStack Query would otherwise keep the password until the screen closes.
    auth.reset();
  }

  const passwordInput = {
    secureTextEntry: true,
    autoComplete: newPassword ? 'new-password' : 'current-password',
  } as const;

  return (
    // Otherwise the first tap on the button only closes the keyboard.
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      <FormField
        label="Email"
        value={form.email}
        onChangeText={edit('email')}
        error={errors.email}
        keyboardType="email-address"
        autoComplete="email"
      />
      <FormField
        label="Password"
        value={form.password}
        onChangeText={edit('password')}
        error={errors.password}
        {...passwordInput}
      />
      {newPassword && (
        <FormField
          label="Confirm password"
          value={form.confirmation}
          onChangeText={edit('confirmation')}
          error={errors.confirmation}
          {...passwordInput}
        />
      )}
      <ErrorText>{errors.form}</ErrorText>
      <Pressable
        accessibilityRole="button"
        disabled={auth.isPending}
        onPress={() => void submit()}
        style={[styles.button, auth.isPending && styles.disabled]}
      >
        <Text style={styles.buttonText}>{title}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        // Leaving Sign up closes this form, which would hide the error if the sign up failed.
        disabled={auth.isPending}
        onPress={link.onPress}
        style={[styles.link, auth.isPending && styles.disabled]}
      >
        <Text style={styles.linkText}>{link.label}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 16 },
  title: { fontSize: 24, fontWeight: 'bold', color: '#1f1f1f' },
  // SPEC §7: touch targets are at least 48 dp. minHeight lets large text grow the button.
  button: {
    minHeight: 48,
    padding: 12,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0b57d0',
  },
  disabled: { opacity: 0.5 },
  buttonText: { fontSize: 16, color: '#ffffff' },
  link: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  linkText: { fontSize: 16, color: '#0b57d0' },
});
