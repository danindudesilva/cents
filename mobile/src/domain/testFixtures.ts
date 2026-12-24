import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type MoneyCase = {
  kind: 'expense' | 'any';
  amountMinor: number;
  currency: string;
  valid: boolean;
  display?: string;
};

type Fixtures = {
  money: MoneyCase[];
  categories: string[];
  today: { instant: string; date: string }[];
  months: { month: string; start: string; endExclusive: string }[];
};

/** The repo-level money/date table shared with the backend (ADR-004). For tests only. */
export const fixtures: Fixtures = JSON.parse(
  readFileSync(join(__dirname, '../../../fixtures/money-date-cases.json'), 'utf8'),
);
