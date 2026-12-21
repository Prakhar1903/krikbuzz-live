export interface SignupFormValues {
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
}

export interface LoginFormValues {
  email: string;
  password: string;
}

export type FieldErrors<T> = Partial<Record<keyof T, string>>;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateSignupForm(values: SignupFormValues): FieldErrors<SignupFormValues> {
  const errors: FieldErrors<SignupFormValues> = {};

  const trimmedName = values.name.trim();
  if (trimmedName.length < 2 || trimmedName.length > 60) {
    errors.name = 'Enter your full name (2 to 60 characters).';
  }

  const trimmedEmail = values.email.trim();
  if (trimmedEmail.length === 0) {
    errors.email = 'Enter your email address.';
  } else if (!EMAIL_PATTERN.test(trimmedEmail)) {
    errors.email = 'Enter a valid email address.';
  }

  // Never trim passwords: leading/trailing spaces can be intentional characters.
  if (values.password.length < 8) {
    errors.password = 'Password must be at least 8 characters long.';
  } else if (values.password.length > 128) {
    errors.password = 'Password must be 128 characters or fewer.';
  }

  if (values.confirmPassword.length === 0) {
    errors.confirmPassword = 'Confirm your password.';
  } else if (values.confirmPassword !== values.password) {
    errors.confirmPassword = 'Passwords do not match.';
  }

  return errors;
}

export function validateLoginForm(values: LoginFormValues): FieldErrors<LoginFormValues> {
  const errors: FieldErrors<LoginFormValues> = {};

  const trimmedEmail = values.email.trim();
  if (trimmedEmail.length === 0) {
    errors.email = 'Enter your email address.';
  } else if (!EMAIL_PATTERN.test(trimmedEmail)) {
    errors.email = 'Enter a valid email address.';
  }

  if (values.password.length === 0) {
    errors.password = 'Enter your password.';
  } else if (values.password.length > 128) {
    errors.password = 'Password must be 128 characters or fewer.';
  }

  return errors;
}
