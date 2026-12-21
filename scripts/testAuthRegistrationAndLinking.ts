import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  deriveDisplayNameFromEmail,
  evaluatePasswordStrength,
  isGmailAddress,
  validateRegistrationForm,
} from '../src/utils/passwordStrength';

// 1. Password strength evaluation
{
  const empty = evaluatePasswordStrength('');
  assert.equal(empty.level, 'empty');
  assert.equal(empty.score, 0);

  const weak = evaluatePasswordStrength('abc');
  assert.equal(weak.level, 'weak');
  assert.equal(weak.criteria.minLength8, false);
  assert.equal(weak.criteria.hasUpperAndLower, false);

  const fair = evaluatePasswordStrength('Abcdefgh');
  assert.equal(fair.level, 'fair');
  assert.equal(fair.criteria.minLength8, true);
  assert.equal(fair.criteria.hasUpperAndLower, true);
  assert.equal(fair.criteria.hasNumber, false);
  assert.equal(fair.criteria.hasSymbol, false);

  const good = evaluatePasswordStrength('Abcdefg1');
  assert.equal(good.level, 'good');
  assert.equal(good.criteria.hasNumber, true);

  const strong = evaluatePasswordStrength('Abcdefg1!');
  assert.equal(strong.level, 'strong');
  assert.equal(strong.score, 4);
  assert.equal(strong.criteria.hasSymbol, true);
  console.log('PASS: password strength evaluation');
}

// 2. Gmail detection
{
  assert.equal(isGmailAddress('User@Gmail.COM '), true);
  assert.equal(isGmailAddress('alice@googlemail.com'), true);
  assert.equal(isGmailAddress('alice@outlook.com'), false);
  assert.equal(isGmailAddress('not-an-email'), false);
  console.log('PASS: Gmail detection');
}

// 3. Registration form validation
{
  const badEmail = validateRegistrationForm({
    email: 'invalid',
    password: 'password123',
    confirmPassword: 'password123',
    acceptedTerms: true,
    requireTerms: true,
  });
  assert.deepEqual(badEmail, { valid: false, errorKey: 'invalidEmailError' });

  const shortPass = validateRegistrationForm({
    email: 'test@example.com',
    password: '123',
    confirmPassword: '123',
    acceptedTerms: true,
    requireTerms: true,
  });
  assert.deepEqual(shortPass, { valid: false, errorKey: 'passwordTooShort' });

  const mismatch = validateRegistrationForm({
    email: 'test@example.com',
    password: 'password1',
    confirmPassword: 'password2',
    acceptedTerms: true,
    requireTerms: true,
  });
  assert.deepEqual(mismatch, { valid: false, errorKey: 'passwordsDoNotMatch' });

  const missingTerms = validateRegistrationForm({
    email: 'test@example.com',
    password: 'password1',
    confirmPassword: 'password1',
    acceptedTerms: false,
    requireTerms: true,
  });
  assert.deepEqual(missingTerms, { valid: false, errorKey: 'termsRequiredError' });

  const ok = validateRegistrationForm({
    email: '  Test.User@Gmail.com ',
    password: 'password1',
    confirmPassword: 'password1',
    acceptedTerms: false,
    requireTerms: false,
  });
  assert.deepEqual(ok, { valid: true, normalizedEmail: 'test.user@gmail.com' });
  console.log('PASS: registration form validation');
}

// 4. Display name derivation
{
  assert.equal(deriveDisplayNameFromEmail('marco.rossi_99@gmail.com'), 'Marco Rossi 99');
  assert.equal(deriveDisplayNameFromEmail('anna-maria@example.com'), 'Anna Maria');
  assert.equal(deriveDisplayNameFromEmail(''), 'QuotaPay User');
  console.log('PASS: display name derivation');
}

// 5. Email template responsive + prefetch-proof checks
{
  const templatePath = path.resolve(__dirname, '..', 'supabase', 'templates', 'confirm-signup.html');
  const html = fs.readFileSync(templatePath, 'utf8');
  assert.ok(html.includes('name="viewport"'), 'missing viewport meta');
  assert.ok(html.includes('@media only screen and (max-width: 480px)'), 'missing mobile media query');
  assert.ok(html.includes('https://quotapay.me/auth/confirm?token_hash={{ .TokenHash }}&type=signup'), 'missing HTTPS token_hash signup link');
  assert.ok(html.includes('{{ .Token }}'), 'missing 6-digit OTP token placeholder');
  assert.ok(!html.includes('word-break:break-all'), 'must not use word-break:break-all in email template');
  assert.ok(!html.includes('{{ .ConfirmationURL }}'), 'must not use raw ConfirmationURL that scanners prefetch');
  assert.ok(!html.includes('quotapay://'), 'must not use raw custom scheme in email button');
  console.log('PASS: confirm-signup.html responsive and prefetch-proof checks');
}

// 6. EmailConfirmScreen & AuthScreen static invariants
{
  const confirmScreenPath = path.resolve(__dirname, '..', 'src', 'screens', 'EmailConfirmScreen.tsx');
  const confirmSrc = fs.readFileSync(confirmScreenPath, 'utf8');
  assert.ok(confirmSrc.includes("'pending_confirmation'"), 'missing pending_confirmation state');
  assert.ok(confirmSrc.includes('RESEND_COOLDOWN_SECONDS = 60'), 'missing 60s resend cooldown');
  assert.ok(confirmSrc.includes('verifyEmailOtpCode'), 'missing OTP verification handler');
  assert.ok(confirmSrc.includes('resendSignupConfirmation'), 'missing resend handler');
  assert.ok(confirmSrc.includes("return 'ready';"), 'must require explicit user tap on confirm');

  const authServicePath = path.resolve(__dirname, '..', 'src', 'services', 'auth', 'AuthService.ts');
  const authServiceSrc = fs.readFileSync(authServicePath, 'utf8');
  assert.ok(authServiceSrc.includes('export function reconcileAccountProfileMerge'), 'missing reconcileAccountProfileMerge export');
  assert.ok(authServiceSrc.includes('needsEmailConfirmation: true'), 'missing needsEmailConfirmation return');
  assert.ok(authServiceSrc.includes('existingRec.userId !== googleUser.id'), 'missing canonical user_id reconciliation check');
  assert.ok(authServiceSrc.includes('const emailSha = sha256Hex(emailKey);'), 'missing sha256 vault cleanup in deleteAccount');
  console.log('PASS: EmailConfirmScreen and AuthService static invariants');
}

// 7. Reconcile logic unit verification (standalone mirror of pure merge semantics)
{
  const migratePath = path.resolve(
    __dirname,
    '..',
    'supabase',
    'migrations',
    '20261222000001_reconcile_quota_accounts.sql'
  );
  const sql = fs.readFileSync(migratePath, 'utf8');
  assert.ok(sql.includes('CREATE UNIQUE INDEX IF NOT EXISTS uniq_quota_accounts_user_id'), 'missing unique index on user_id');
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.reconcile_quota_account'), 'missing reconcile_quota_account RPC');
  console.log('PASS: SQL migration checks');
}

console.log('\nALL AUTH REGISTRATION & ACCOUNT LINKING TESTS PASSED.');
