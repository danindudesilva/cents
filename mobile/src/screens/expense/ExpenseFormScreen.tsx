import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { type ComponentRef, useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Keyboard,
  type LayoutChangeEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAccountDatabase } from '../../db/AccountDatabase';
import {
  checkUnchanged,
  createExpense,
  deleteExpense,
  getExpense,
  updateExpense,
} from '../../db/expenses';
import { lastRefusalId, removeRefusalsOf } from '../../db/refusals';
import { CATEGORIES } from '../../domain/categories';
import { formatDate, previousDay, today } from '../../domain/dates';
import {
  changedElsewhere,
  deletedElsewhere,
  type ExpenseDetails,
  type ExpenseErrors,
  type ExpenseForm,
  MAX_NOTE_LENGTH,
  noteCounter,
  notSynced,
  restoredFromServer,
  sameExpense,
  validateExpense,
} from '../../domain/expense';
import { amountInput } from '../../domain/money';
import type { RootStackScreenProps } from '../../navigation/types';
import { useSync } from '../../sync/SyncProvider';
import { ErrorText, FormField } from '../FormField';
import { Choice } from './Choice';

const CATEGORY_OPTIONS = CATEGORIES.map(({ code, label }) => ({ value: code, label }));

const DAY_OPTIONS = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
] as const;

/** Adds an expense, or edits the one in the route. */
export function ExpenseFormScreen({ navigation, route }: RootStackScreenProps<'ExpenseForm'>) {
  // Kept from the first render: a quick second tap in the list changes the open form's params.
  const [{ expenseId, draft, refusalId }] = useState(route.params);
  const db = useAccountDatabase();
  const sync = useSync();
  /** The saved expense that the form was filled from. Null when adding. */
  const [shown, setShown] = useState(() =>
    expenseId === undefined ? null : getExpense(db, expenseId),
  );
  const [form, setForm] = useState(() => toForm(shown ?? draft ?? null));
  /** Today, for the Today and Yesterday choices. It moves on if the form is left open past midnight. */
  const [now, setNow] = useState(today);
  const [errors, setErrors] = useState<ExpenseErrors & { form?: string }>({});
  const [deleted, setDeleted] = useState(
    expenseId !== undefined && !shown ? 'This expense was deleted' : null,
  );
  // The screen stays up while it closes, so a second tap would add the expense twice.
  const done = useRef(false);
  /** Refusals up to this one came before the form, so their notices stay. */
  const [lastRefusal] = useState(() => lastRefusalId(db));
  /** The server rejected this phone's change since the form was filled, so a difference is not another phone's. */
  const rejected = useRef(false);
  const navigationBar = useNavigationBarSpace();
  const fields = useRef<ComponentRef<typeof ScrollView>>(null);
  /** How far down each field that can have an error is. */
  const positions = useRef({ amount: 0, category: 0, date: 0 });

  const edit = (changes: Partial<ExpenseForm>) =>
    setForm((current) => ({ ...current, ...changes }));

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        return;
      }
      const current = today();
      setNow(current);
      // Once something is entered the date stays, because the user may have meant the day before.
      setForm((form) => (isEmpty(form) && form.date === now ? { ...form, date: current } : form));
    });
    return () => listener.remove();
  }, [now]);

  useEffect(
    () =>
      sync.onRefused(({ outcome, change }) => {
        if (outcome === 'rejected' && change.recordId === expenseId) {
          rejected.current = true;
        }
      }),
    [sync, expenseId],
  );

  function chooseDay(day: 'today' | 'yesterday') {
    const current = today();
    setNow(current);
    edit({ date: day === 'today' ? current : previousDay(current) });
  }

  function track(field: keyof ExpenseErrors, { nativeEvent }: LayoutChangeEvent) {
    positions.current[field] = nativeEvent.layout.y;
  }

  /** Runs `write` and closes the form, unless it returns false. */
  function submit(write: () => boolean) {
    if (done.current) {
      return;
    }
    try {
      if (!write()) {
        return;
      }
    } catch {
      // For example, the phone's storage is full.
      setErrors({ form: 'Something went wrong. Please try again' });
      return;
    }
    done.current = true;
    navigation.goBack();
    sync.changed();
  }

  function save(): boolean {
    const result = validateExpense(form, today());
    if ('errors' in result) {
      setErrors(result.errors);
      // Save is always visible, so the first error may be scrolled out of view.
      const first = (['amount', 'category', 'date'] as const).find((field) => result.errors[field]);
      fields.current?.scrollTo({ y: first && positions.current[first] });
      return false;
    }
    if (expenseId === undefined || !shown) {
      createExpense(db, result.expense, refusalId);
      return true;
    }
    const state = checkUnchanged(db, expenseId, shown);
    // What the form shows is not saved any more if the server rejected it, so don't close as if it were.
    const lost = rejected.current && state !== 'unchanged';
    if (sameExpense(result.expense, shown) && !lost) {
      // Queuing it would raise the version, and another phone's real edit would then be rejected.
      return true;
    }
    if (state === 'deleted') {
      if (!rejected.current) {
        // A rejected new expense has its only copy in the refusal, so that one stays.
        removeRefusalsOf(db, expenseId, lastRefusal);
      }
      setDeleted(rejected.current ? notSynced(shown) : deletedElsewhere(shown));
      return false;
    }
    if (state === 'changed') {
      showTheirs(expenseId, shown);
      return false;
    }
    updateExpense(db, expenseId, result.expense);
    return true;
  }

  function remove(id: string, expense: ExpenseDetails): boolean {
    const state = checkUnchanged(db, id, expense);
    if (state === 'changed') {
      showTheirs(id, expense);
      return false;
    }
    // Already deleted on another phone counts as done (AC-EXP-12).
    if (state === 'deleted') {
      removeRefusalsOf(db, id, lastRefusal);
    } else {
      deleteExpense(db, id);
    }
    return true;
  }

  /** The expense changed while the form was open, so start again from the server's copy. */
  function showTheirs(id: string, mine: ExpenseDetails) {
    removeRefusalsOf(db, id, lastRefusal);
    const theirs = getExpense(db, id);
    setShown(theirs);
    setForm(toForm(theirs));
    setErrors({ form: rejected.current ? restoredFromServer(mine) : changedElsewhere(mine) });
    rejected.current = false;
  }

  function confirmDelete(id: string, expense: ExpenseDetails) {
    Alert.alert('Delete this expense?', "You can't undo this.", [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => submit(() => remove(id, expense)) },
    ]);
  }

  function pickDate() {
    // UTC both ways, so the phone's time zone can't move the date to another day.
    DateTimePickerAndroid.open({
      mode: 'date',
      timeZoneName: 'UTC',
      value: new Date(`${form.date}T00:00:00Z`),
      onValueChange: (_, picked) => edit({ date: picked.toISOString().slice(0, 10) }),
    });
  }

  const title = (
    <Text accessibilityRole="header" style={styles.title}>
      {expenseId === undefined ? 'Add expense' : 'Edit expense'}
    </Text>
  );
  if (deleted) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        {title}
        <ErrorText>{deleted}</ErrorText>
      </ScrollView>
    );
  }

  const yesterday = previousDay(now);
  return (
    <View style={styles.screen}>
      <ScrollView
        ref={fields}
        testID="fields"
        // Otherwise the first tap on an option only closes the keyboard.
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        {title}
        <View testID="amount" onLayout={(event) => track('amount', event)}>
          <FormField
            label="Amount (Rs)"
            value={form.amountText}
            onChangeText={(amountText) => edit({ amountText })}
            error={errors.amount}
            keyboardType="number-pad"
            autoFocus={expenseId === undefined}
          />
        </View>
        <View testID="category" onLayout={(event) => track('category', event)} style={styles.field}>
          <Text style={styles.label}>Category</Text>
          <Choice
            label="Category"
            options={CATEGORY_OPTIONS}
            selected={form.category}
            onSelect={(category) => edit({ category })}
          />
          <ErrorText>{errors.category}</ErrorText>
        </View>
        <View testID="date" onLayout={(event) => track('date', event)} style={styles.field}>
          <Text style={styles.label}>Date</Text>
          <Choice
            label="Date"
            options={DAY_OPTIONS}
            selected={form.date === now ? 'today' : form.date === yesterday ? 'yesterday' : null}
            onSelect={chooseDay}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Date, ${formatDate(form.date)}`}
            onPress={pickDate}
            style={styles.date}
          >
            <Text style={styles.dateText}>{formatDate(form.date)}</Text>
          </Pressable>
          <ErrorText>{errors.date}</ErrorText>
        </View>
        <View style={styles.field}>
          <FormField
            label="Note"
            value={form.note}
            onChangeText={(note) => edit({ note })}
            maxLength={MAX_NOTE_LENGTH}
            autoCapitalize="sentences"
            autoCorrect
          />
          <Text style={styles.label}>{noteCounter(form.note)}</Text>
        </View>
      </ScrollView>
      {/* Outside the scrolling fields, so it stays visible above the keyboard. */}
      <View testID="footer" style={[styles.footer, { paddingBottom: 8 + navigationBar }]}>
        <ErrorText>{errors.form}</ErrorText>
        <View style={styles.actions}>
          <Pressable accessibilityRole="button" onPress={() => submit(save)} style={styles.save}>
            <Text style={styles.saveText}>Save</Text>
          </Pressable>
          {expenseId !== undefined && shown && (
            <Pressable
              accessibilityRole="button"
              onPress={() => confirmDelete(expenseId, shown)}
              style={styles.delete}
            >
              <Text style={styles.deleteText}>Delete</Text>
            </Pressable>
          )}
        </View>
      </View>
    </View>
  );
}

/**
 * The space to leave for Android's navigation bar. None while the keyboard is open: it covers the bar,
 * and Android then reports the keyboard's height as the bar's, which would count the keyboard twice.
 */
function useNavigationBarSpace(): number {
  const { bottom } = useSafeAreaInsets();
  const [keyboardOpen, setKeyboardOpen] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const listeners = [
      Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true)),
      Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false)),
    ];
    return () => listeners.forEach((listener) => listener.remove());
  }, []);
  return keyboardOpen ? 0 : bottom;
}

function isEmpty({ amountText, category, note }: ExpenseForm): boolean {
  return amountText === '' && category === null && note === '';
}

function toForm(expense: ExpenseDetails | null): ExpenseForm {
  return expense
    ? {
        amountText: amountInput(expense.amount),
        category: expense.category,
        date: expense.date,
        note: expense.note,
      }
    : { amountText: '', category: null, date: today(), note: '' };
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 16 },
  footer: { paddingHorizontal: 16, paddingTop: 8, gap: 8 },
  title: { fontSize: 24, fontWeight: 'bold', color: '#1f1f1f' },
  field: { gap: 4 },
  label: { fontSize: 14, color: '#1f1f1f' },
  // SPEC §7: touch targets are at least 48 dp. minHeight lets large text grow the button.
  date: { minHeight: 48, justifyContent: 'center' },
  dateText: { fontSize: 16, color: '#0b57d0' },
  actions: { flexDirection: 'row', gap: 8 },
  save: {
    flex: 1,
    minHeight: 48,
    padding: 12,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0b57d0',
  },
  saveText: { fontSize: 16, color: '#ffffff' },
  delete: { minHeight: 48, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  deleteText: { fontSize: 16, color: '#b3261e' },
});
