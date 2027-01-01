import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useReducer } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useAccountDatabase } from '../../db/AccountDatabase';
import { removeRefusal } from '../../db/refusals';
import type { RootStackParamList } from '../../navigation/types';
import { nextNotice } from '../../sync/notices';

/**
 * The oldest change that the server refused, until the user closes it. Then the next one. Read from the
 * database on each render, so render it again after a sync.
 */
export function SyncNotice() {
  const db = useAccountDatabase();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [, readAgain] = useReducer((count: number) => count + 1, 0);
  const notice = nextNotice(db);
  if (!notice) {
    return null;
  }
  const { id, text, editAgain } = notice;

  function dismiss() {
    removeRefusal(db, id);
    readAgain();
  }

  function openForm() {
    // A quick second tap would otherwise close the next notice behind the form, unseen.
    if (navigation.isFocused()) {
      navigation.navigate('ExpenseForm', editAgain!);
      dismiss();
    }
  }

  return (
    <View style={styles.notice}>
      <Text accessibilityLiveRegion="polite" style={styles.text}>
        {text}
      </Text>
      <View style={styles.actions}>
        {editAgain && <Action label="Edit again" onPress={openForm} />}
        <Action label="Dismiss" onPress={dismiss} />
      </View>
    </View>
  );
}

function Action({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.action}>
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  notice: {
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingTop: 12,
    borderRadius: 4,
    backgroundColor: '#fdeee0',
  },
  text: { fontSize: 16, color: '#1f1f1f' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', columnGap: 24 },
  // SPEC §7: touch targets are at least 48 dp.
  action: { minWidth: 48, minHeight: 48, justifyContent: 'center' },
  actionText: { fontSize: 16, color: '#0b57d0' },
});
