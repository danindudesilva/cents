package com.cents.shared;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Arrays;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;

class CategoryCodeTest {

  @Test
  void hasExactlyTheSharedCodes() {
    assertThat(Arrays.stream(CategoryCode.values()).map(CategoryCode::code))
        .containsExactlyElementsOf(Fixtures.CASES.categories());
  }

  @ParameterizedTest
  @EnumSource(CategoryCode.class)
  void readsItsOwnCode(CategoryCode category) {
    assertThat(CategoryCode.fromCode(category.code())).isEqualTo(category);
  }

  @ParameterizedTest
  @NullAndEmptySource
  @ValueSource(
      strings = {"Food & Groceries", "0", "food_groceries", " FOOD_GROCERIES", "GROCERIES"})
  void rejectsLabelsOrdinalsAndUnknownCodes(String input) {
    assertThatThrownBy(() -> CategoryCode.fromCode(input))
        .isInstanceOf(IllegalArgumentException.class);
  }
}
