import { StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

type Props = TextInputProps & { label: string; error?: string };

export function FormField({ label, error, ...input }: Props) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        style={[styles.input, error !== undefined && styles.invalid]}
        {...input}
      />
      <ErrorText>{error}</ErrorText>
    </View>
  );
}

/** Read out by screen readers when it appears. */
export function ErrorText({ children }: { children?: string }) {
  if (!children) {
    return null;
  }
  return (
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  field: { gap: 4 },
  label: { fontSize: 14, color: '#1f1f1f' },
  // SPEC §7: at least 48 dp. minHeight lets large text grow the input.
  input: {
    minHeight: 48,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#747775',
    borderRadius: 4,
    fontSize: 16,
    color: '#1f1f1f',
  },
  invalid: { borderColor: '#b3261e' },
  error: { fontSize: 14, color: '#b3261e' },
});
