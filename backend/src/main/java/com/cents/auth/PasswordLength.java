package com.cents.auth;

import jakarta.validation.Constraint;
import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;
import jakarta.validation.Payload;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * 10–128 characters (SPEC §5). Counts characters (code points), not UTF-16 units as {@code @Size}
 * does, so an emoji counts once.
 */
@Target({ElementType.FIELD, ElementType.RECORD_COMPONENT, ElementType.PARAMETER})
@Retention(RetentionPolicy.RUNTIME)
@Constraint(validatedBy = PasswordLength.Validator.class)
@interface PasswordLength {

  int MIN = 10;
  int MAX = 128;

  String message() default "Use at least 10 characters";

  Class<?>[] groups() default {};

  Class<? extends Payload>[] payload() default {};

  class Validator implements ConstraintValidator<PasswordLength, String> {

    @Override
    public boolean isValid(String password, ConstraintValidatorContext context) {
      int length = password == null ? 0 : password.codePointCount(0, password.length());
      if (length > MAX) {
        context.disableDefaultConstraintViolation();
        context
            .buildConstraintViolationWithTemplate("Use at most 128 characters")
            .addConstraintViolation();
        return false;
      }
      return length >= MIN;
    }
  }
}
