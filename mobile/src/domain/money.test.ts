import { amountInput, expenseAmount, formatMoney, money, parseAmount } from './money';
import { fixtures } from './testFixtures';

const create = { expense: expenseAmount, any: money };
const valid = fixtures.money.filter((c) => c.valid);
const invalid = fixtures.money.filter((c) => !c.valid);

describe('shared table', () => {
  test.each(valid)('$kind $amountMinor $currency shows as $display', (c) => {
    const amount = create[c.kind](c.amountMinor, c.currency);

    expect(amount).toEqual({ amountMinor: c.amountMinor, currency: c.currency });
    expect(formatMoney(amount)).toBe(c.display);
  });

  test.each(invalid)('$kind $amountMinor $currency is rejected', (c) => {
    expect(() => create[c.kind](c.amountMinor, c.currency)).toThrow(RangeError);
  });

  test.each(valid.filter((c) => c.kind === 'expense'))('$display parses back', (c) => {
    expect(parseAmount(c.display!)?.amountMinor).toBe(c.amountMinor);
  });
});

test.each([
  [100, '1'],
  [1_250_000, '12500'],
  [1_000_000_000, '10000000'],
])('%d is edited as "%s", which parses back', (amountMinor, text) => {
  expect(amountInput(expenseAmount(amountMinor, 'LKR'))).toBe(text);
  expect(parseAmount(text)?.amountMinor).toBe(amountMinor);
});

test.each([NaN, Infinity, 100.5, Number.MAX_SAFE_INTEGER + 1])(
  '%p is not an exact amount',
  (amountMinor) => {
    expect(() => money(amountMinor, 'LKR')).toThrow(RangeError);
  },
);

test.each([
  ['1', 100],
  ['12500', 1_250_000],
  ['12,500', 1_250_000],
  ['  12500 ', 1_250_000],
  ['10000000', 1_000_000_000],
])('parses "%s"', (text, amountMinor) => {
  expect(parseAmount(text)).toEqual({ amountMinor, currency: 'LKR' });
});

// AC-EXP-02
test.each([
  '',
  ' ',
  '0',
  '-1',
  '12.5',
  '12.00',
  '12,50',
  ',500',
  '1e3',
  'abc',
  '10000001',
  '9'.repeat(400),
])('AC-EXP-02: does not parse "%s"', (text) => {
  expect(parseAmount(text)).toBeNull();
});
