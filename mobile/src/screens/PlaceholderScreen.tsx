import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';

type Link = { label: string; onPress: () => void };

/** Stands in for a screen until its own task builds it. */
export function PlaceholderScreen({ title, links = [] }: { title: string; links?: Link[] }) {
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      {links.map(({ label, onPress }, index) => (
        <Pressable key={index} accessibilityRole="button" onPress={onPress} style={styles.link}>
          <Text style={styles.linkText}>{label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 8 },
  title: { fontSize: 24, fontWeight: 'bold', color: '#1f1f1f' },
  // SPEC §7: touch targets are at least 48 dp. minHeight lets large text grow the button.
  link: { minHeight: 48, justifyContent: 'center' },
  linkText: { fontSize: 16, color: '#0b57d0' },
});
