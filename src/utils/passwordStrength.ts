export type PasswordStrengthLevel = 'empty' | 'weak' | 'fair' | 'good' | 'strong';

export interface PasswordStrengthCriteria {
  minLength8: boolean;
  hasUpperAndLower: boolean;
  hasNumber: boolean;
  hasSymbol: boolean;
}

export interface PasswordStrengthResult {
  score: 0 | 1 | 2 | 3 | 4;
  level: PasswordStrengthLevel;
  criteria: PasswordStrengthCriteria;
}

export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  const value = typeof password === 'string' ? password : '';
  const criteria: PasswordStrengthCriteria = {
    minLength8: value.length >= 8,
    hasUpperAndLower: /[a-z]/.test(value) && /[A-Z]/.test(value),
    hasNumber: /\d/.test(value),
    hasSymbol: /[^A-Za-z0-9]/.test(value),
  };

  if (!value) {
    return { score: 0, level: 'empty', criteria };
  }

  const rawScore =
    (criteria.minLength8 ? 1 : 0) +
    (criteria.hasUpperAndLower ? 1 : 0) +
    (criteria.hasNumber ? 1 : 0) +
    (criteria.hasSymbol ? 1 : 0);

  const score = Math.min(4, Math.max(0, rawScore)) as 0 | 1 | 2 | 3 | 4;

  let level: PasswordStrengthLevel;
  if (score <= 1) {
    level = 'weak';
  } else if (score === 2) {
    level = 'fair';
  } else if (score === 3) {
    level = 'good';
  } else {
    level = 'strong';
  }

  return { score, level, criteria };
}

export function isGmailAddress(email: string): boolean {
  if (typeof email !== 'string') return false;
  const normalized = email.trim().toLowerCase();
  return /^[^\s@]+@(gmail\.com|googlemail\.com)$/.test(normalized);
}

export type RegistrationValidationError =
  | 'invalidEmailError'
  | 'passwordTooShort'
  | 'passwordsDoNotMatch'
  | 'termsRequiredError';

export interface ValidateRegistrationParams {
  email: string;
  password: string;
  confirmPassword: string;
  acceptedTerms: boolean;
  requireTerms: boolean;
}

export function validateRegistrationForm(
  params: ValidateRegistrationParams
): { valid: true; normalizedEmail: string } | { valid: false; errorKey: RegistrationValidationError } {
  const normalizedEmail = (params.email || '').trim().toLowerCase();
  if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    return { valid: false, errorKey: 'invalidEmailError' };
  }

  if (!params.password || params.password.length < 6) {
    return { valid: false, errorKey: 'passwordTooShort' };
  }

  if (params.password !== params.confirmPassword) {
    return { valid: false, errorKey: 'passwordsDoNotMatch' };
  }

  if (params.requireTerms && !params.acceptedTerms) {
    return { valid: false, errorKey: 'termsRequiredError' };
  }

  return { valid: true, normalizedEmail };
}

export function deriveDisplayNameFromEmail(email: string): string {
  const normalized = (email || '').trim().toLowerCase();
  const prefix = normalized.split('@')[0] || '';
  const cleaned = prefix
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'QuotaPay User';
  return cleaned
    .split(' ')
    .map((word) => (word.length > 0 ? word[0].toUpperCase() + word.slice(1) : ''))
    .join(' ');
}
