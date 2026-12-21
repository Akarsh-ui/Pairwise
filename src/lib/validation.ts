export const NAME_REGEX = /^[\p{L}][\p{L}\s'-]{1,49}$/u;
export const EMAIL_REGEX =
  /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

export const AVATAR_COLORS = [
  'cobalt',
  'tangerine',
  'citrus',
  'lavender',
  'ink',
  'lime',
] as const;

export const AVATAR_STYLES = ['geometric', 'silhouette', 'initials'] as const;

export function validateName(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'Full name is required.';
  if (trimmed.length < 2) return 'Name must be at least 2 characters.';
  if (trimmed.length > 50) return 'Name cannot exceed 50 characters.';
  if (!NAME_REGEX.test(trimmed)) {
    return 'Use letters, spaces, apostrophes, or hyphens only (no numbers).';
  }
  return null;
}

export function validateEmail(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'Email address is required.';
  if (trimmed.length > 120) return 'Email address is too long.';
  if (!EMAIL_REGEX.test(trimmed)) {
    return 'Enter a valid email address (for example, name@gmail.com).';
  }
  return null;
}

export interface PasswordCheckResult {
  minLength: boolean;
  hasUpper: boolean;
  hasLower: boolean;
  hasNumber: boolean;
  hasSpecial: boolean;
  score: number; // 0..5
  label: 'Empty' | 'Weak' | 'Fair' | 'Good' | 'Strong';
  error: string | null;
}

export function evaluatePassword(password: string): PasswordCheckResult {
  const minLength = password.length >= 8;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);

  const passed = [minLength, hasUpper, hasLower, hasNumber, hasSpecial].filter(
    Boolean,
  ).length;

  let label: PasswordCheckResult['label'] = 'Empty';
  if (password.length > 0) {
    if (passed <= 2) label = 'Weak';
    else if (passed === 3) label = 'Fair';
    else if (passed === 4) label = 'Good';
    else label = 'Strong';
  }

  let error: string | null = null;
  if (!password) error = 'Password is required.';
  else if (password.length > 128) error = 'Password cannot exceed 128 characters.';
  else if (!minLength) error = 'Use at least 8 characters.';
  else if (!hasUpper) error = 'Add at least one uppercase letter.';
  else if (!hasLower) error = 'Add at least one lowercase letter.';
  else if (!hasNumber) error = 'Add at least one number.';
  else if (!hasSpecial) error = 'Add at least one special character.';

  return {
    minLength,
    hasUpper,
    hasLower,
    hasNumber,
    hasSpecial,
    score: passed,
    label,
    error,
  };
}
