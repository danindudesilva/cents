import { useIsFocused } from '@react-navigation/native';
import { FlashList } from '@shopify/flash-list';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAccountDatabase } from '../../db/AccountDatabase';
import { getMonth, type MonthExpense, type MonthSummary } from '../../db/month';
import { CATEGORIES, categoryLabel } from '../../domain/categories';
import {
  formatDate,
  formatMonth,
  type Month,
  monthOf,
  nextMonth,
  previousMonth,
} from '../../domain/dates';
import { formatMoney, type Money } from '../../domain/money';
import type { RootStackScreenProps } from '../../navigation/types';
import { useSyncState } from '../../sync/SyncProvider';
import { SyncNotice } from './SyncNotice';
import { useToday } from './useToday';

/** Home: where the money went in one month, read from this phone's database. */
export function MonthScreen({ navigation }: RootStackScreenProps<'Month'>) {
  const db = useAccountDatabase();
  // Renders again, and so reads again, on return from the form.
  useIsFocused();
  // The same after a sync, for new data, the "Not synced" markers and the notice.
  useSyncState();
  const currentMonth = monthOf(useToday());
  /** Null follows the current month, so it moves on at midnight. */
  const [earlierMonth, setEarlierMonth] = useState<Month | null>(null);
  const month = earlierMonth ?? currentMonth;
  const { bottom } = useSafeAreaInsets();
  const summary = getMonth(db, month);

  function show(chosen: Month) {
    setEarlierMonth(chosen < currentMonth ? chosen : null);
  }

  return (
    <View style={styles.screen}>
      <View style={styles.months}>
        <MonthButton label="Previous month" symbol="‹" onPress={() => show(previousMonth(month))} />
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.title}>
          {formatMonth(month)}
        </Text>
        <MonthButton
          label="Next month"
          symbol="›"
          disabled={month >= currentMonth}
          onPress={() => show(nextMonth(month))}
        />
      </View>
      <SyncNotice />
      <FlashList
        // Another month starts at the top.
        key={month}
        data={summary.expenses}
        keyExtractor={({ id }) => id}
        renderItem={({ item }) => (
          <ExpenseRow
            expense={item}
            onPress={() => navigation.navigate('ExpenseForm', { expenseId: item.id })}
          />
        )}
        ListHeaderComponent={
          <View>
            <Totals month={month} summary={summary} />
            <View style={styles.links}>
              <LinkButton label="Budgets" onPress={() => navigation.navigate('Budgets')} />
              <LinkButton label="Settings" onPress={() => navigation.navigate('Settings')} />
            </View>
          </View>
        }
        // Otherwise a new expense at the top scrolls the total out of view.
        maintainVisibleContentPosition={{ disabled: true }}
        contentContainerStyle={styles.content}
      />
      <View style={[styles.footer, { paddingBottom: 8 + bottom }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add expense"
          onPress={() => navigation.navigate('ExpenseForm', {})}
          style={styles.add}
        >
          <Text style={styles.addText}>+ Add expense</Text>
        </Pressable>
      </View>
    </View>
  );
}

function Totals({ month, summary }: { month: Month; summary: MonthSummary }) {
  return (
    <View>
      <AmountRow label="Total" amount={summary.total} bold />
      {summary.expenses.length === 0 && (
        <Text style={styles.empty}>No expenses in {formatMonth(month)}</Text>
      )}
      {CATEGORIES.filter(({ code }) => summary.byCategory[code].amountMinor > 0).map(
        ({ code, label }) => (
          <AmountRow key={code} label={label} amount={summary.byCategory[code]} />
        ),
      )}
    </View>
  );
}

type AmountRowProps = { label: string; amount: Money; bold?: boolean };

function AmountRow({ label, amount, bold = false }: AmountRowProps) {
  const text = [styles.text, bold && styles.total];
  return (
    // Read out as one item.
    <View
      accessible
      accessibilityLabel={`${label}, ${formatMoney(amount)}`}
      style={styles.amountRow}
    >
      <Text style={text}>{label}</Text>
      <Text style={text}>{formatMoney(amount)}</Text>
    </View>
  );
}

function ExpenseRow({ expense, onPress }: { expense: MonthExpense; onPress: () => void }) {
  const { amount, category, date, note, unsynced } = expense;
  const details = [note, unsynced && 'Not synced'].filter(Boolean).join(', ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Edit ${categoryLabel(category)} ${formatMoney(amount)} on ${formatDate(date)}`}
      accessibilityValue={details ? { text: details } : undefined}
      onPress={onPress}
      style={styles.expense}
    >
      <View style={styles.expenseLine}>
        <Text style={styles.text}>{categoryLabel(category)}</Text>
        <Text style={styles.text}>{formatMoney(amount)}</Text>
      </View>
      <View style={styles.expenseLine}>
        <Text style={styles.detail}>{formatDate(date)}</Text>
        {unsynced && <Text style={styles.unsynced}>Not synced</Text>}
      </View>
      {note !== '' && <Text style={styles.detail}>{note}</Text>}
    </Pressable>
  );
}

type MonthButtonProps = { label: string; symbol: string; disabled?: boolean; onPress: () => void };

function MonthButton({ label, symbol, disabled = false, onPress }: MonthButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={[styles.monthButton, disabled && styles.disabled]}
    >
      <Text style={styles.monthSymbol}>{symbol}</Text>
    </Pressable>
  );
}

function LinkButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.link}>
      <Text style={styles.linkText}>{label}</Text>
    </Pressable>
  );
}

// SPEC §7: touch targets are at least 48 dp. minHeight and wrapping let large text grow the rows.
const styles = StyleSheet.create({
  screen: { flex: 1 },
  months: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 },
  monthButton: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  monthSymbol: { fontSize: 28, color: '#0b57d0' },
  disabled: { opacity: 0.3 },
  title: { flex: 1, textAlign: 'center', fontSize: 24, fontWeight: 'bold', color: '#1f1f1f' },
  content: { paddingHorizontal: 16, paddingBottom: 16 },
  amountRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: 16,
    paddingVertical: 6,
  },
  text: { fontSize: 16, color: '#1f1f1f' },
  total: { fontSize: 20, fontWeight: 'bold' },
  empty: { paddingVertical: 8, fontSize: 16, color: '#444746' },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: 24 },
  link: { minWidth: 48, minHeight: 48, justifyContent: 'center' },
  linkText: { fontSize: 16, color: '#0b57d0' },
  expense: {
    minHeight: 48,
    paddingVertical: 8,
    justifyContent: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#747775',
  },
  expenseLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: 16,
  },
  detail: { fontSize: 14, color: '#444746' },
  unsynced: { fontSize: 14, color: '#8a4b00' },
  footer: { paddingHorizontal: 16, paddingTop: 8 },
  add: {
    minHeight: 48,
    padding: 12,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0b57d0',
  },
  addText: { fontSize: 16, color: '#ffffff' },
});
