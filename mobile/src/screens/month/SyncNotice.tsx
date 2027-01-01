import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useReducer, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useAccountDatabase } from '../../db/AccountDatabase';
import { removeRefusal } from '../../db/refusals';
import type { RootStackParamList } from '../../navigation/types';
import { nextNotice } from '../../sync/notices';
import { ErrorText } from '../FormField';

const DOUBLE_TAP_MS = 500;

/**
 * The oldest change that the server refused, until the user closes it. Then the next one. Read from the
 * database on each render, so render it again after a sync.
 */
export function SyncNotice() {
  const db = useAccountDatabase();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  /** Always a new object, so that closing a notice also reads the next one. */
  const [{ failed }, setClosed] = useReducer((_: unknown, failed: boolean) => ({ failed }), {
    failed: false,
  });
  /** When the last notice was closed. */
  const closedAt = useRef(-Infinity);
  const notice = nextNotice(db);
  if (!notice) {
    return null;
  }
  const { id, text, now, editAgain, closeLabel } = notice;

  /**
   * False for a tap that may be the second of a double tap, and so not meant for this notice. The screen
   * can also still get taps while the form opens, and Discard would then delete the only copy.
   */
  const canTap = () =>
    navigation.isFocused() && performance.now() - closedAt.current >= DOUBLE_TAP_MS;

  function close() {
    try {
      removeRefusal(db, id);
      closedAt.current = performance.now();
      setClosed(false);
    } catch {
      // For example, the phone's storage is full. The notice stays.
      setClosed(true);
    }
  }

  function dismiss() {
    if (canTap()) {
      close();
    }
  }

  function openForm() {
    if (!editAgain || !canTap()) {
      return;
    }
    // A draft is the only copy of the expense, so saving the form closes its notice.
    if (!('draft' in editAgain)) {
      close();
    }
    navigation.navigate('ExpenseForm', editAgain);
  }

  return (
    <View style={styles.notice}>
      <Text accessibilityLiveRegion="polite" style={styles.text}>
        {text}
      </Text>
      {now && (
        <Text accessibilityLiveRegion="polite" style={[styles.text, styles.now]}>
          {now}
        </Text>
      )}
      <ErrorText>{failed ? 'Something went wrong. Please try again' : undefined}</ErrorText>
      <View style={styles.actions}>
        {editAgain && <Action label="Edit again" onPress={openForm} />}
        <Action label={closeLabel} onPress={dismiss} />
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
  now: { marginTop: 4, fontWeight: 'bold' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', columnGap: 24 },
  // SPEC §7: touch targets are at least 48 dp.
  action: { minWidth: 48, minHeight: 48, justifyContent: 'center' },
  actionText: { fontSize: 16, color: '#0b57d0' },
});
