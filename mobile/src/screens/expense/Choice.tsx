import { Pressable, StyleSheet, Text, View } from 'react-native';

type Option<Value> = { value: Value; label: string };

type Props<Value> = {
  label: string;
  options: readonly Option<Value>[];
  selected: Value | null;
  onSelect: (value: Value) => void;
};

/** Pick one: every option is visible, so choosing takes one tap. */
export function Choice<Value extends string>({ label, options, selected, onSelect }: Props<Value>) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.options}>
      {options.map(({ value, label: text }) => {
        const checked = value === selected;
        return (
          <Pressable
            key={value}
            accessibilityRole="radio"
            accessibilityState={{ checked }}
            onPress={() => onSelect(value)}
            style={[styles.option, checked && styles.checked]}
          >
            <Text style={[styles.text, checked && styles.checkedText]}>{text}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  // SPEC §7: touch targets are at least 48 dp. minHeight lets large text grow the option.
  option: {
    minHeight: 48,
    minWidth: 48,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#747775',
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checked: { backgroundColor: '#0b57d0', borderColor: '#0b57d0' },
  text: { fontSize: 16, color: '#1f1f1f' },
  checkedText: { color: '#ffffff' },
});
