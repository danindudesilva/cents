package com.cents.shared;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cents.shared.Fixtures.MoneyCase;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

class MoneyTest {

  static Stream<MoneyCase> cases() {
    return Fixtures.CASES.money().stream();
  }

  @ParameterizedTest
  @MethodSource("cases")
  void followsTheSharedTable(MoneyCase c) {
    if (c.valid()) {
      Money money = create(c);
      assertThat(money.amountMinor()).isEqualTo(c.amountMinor());
      assertThat(money.currency()).isEqualTo(c.currency());
    } else {
      assertThatThrownBy(() -> create(c)).isInstanceOf(IllegalArgumentException.class);
    }
  }

  @Test
  void zeroIsLkr() {
    assertThat(Money.ZERO).isEqualTo(new Money(0, "LKR"));
  }

  @Test
  void addsPastTheInt32Limit() {
    Money max = Money.expenseAmount(1_000_000_000, "LKR");

    assertThat(max.plus(max).plus(max).amountMinor()).isEqualTo(3_000_000_000L);
  }

  @Test
  void additionOverflowFails() {
    Money huge = new Money(Long.MAX_VALUE - 7, "LKR"); // Largest multiple of 100.

    assertThatThrownBy(() -> huge.plus(huge)).isInstanceOf(ArithmeticException.class);
  }

  @Test
  void nullCurrencyIsRejected() {
    assertThatThrownBy(() -> new Money(100, null)).isInstanceOf(IllegalArgumentException.class);
  }

  private static Money create(MoneyCase c) {
    return switch (c.kind()) {
      case "expense" -> Money.expenseAmount(c.amountMinor(), c.currency());
      case "any" -> new Money(c.amountMinor(), c.currency());
      default -> throw new IllegalStateException("Unknown kind " + c.kind());
    };
  }
}
