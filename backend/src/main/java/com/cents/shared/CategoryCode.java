package com.cents.shared;

/**
 * The 13 fixed categories (SPEC §2). The code is the stable name used in the DB, the API and on the
 * phone (ADR-005): never store the label or the ordinal.
 */
public enum CategoryCode {
  FOOD_GROCERIES,
  TRANSPORT,
  HOUSING_RENT,
  ELECTRICITY,
  WATER,
  INTERNET,
  PHONE,
  HEALTH_WELLNESS,
  MEDICINE,
  EDUCATION,
  HOUSEHOLD,
  ENTERTAINMENT,
  OTHER;

  public String code() {
    return name();
  }

  public static CategoryCode fromCode(String code) {
    if (code != null) {
      for (CategoryCode category : values()) {
        if (category.code().equals(code)) {
          return category;
        }
      }
    }
    throw new IllegalArgumentException("Unknown category code");
  }
}
