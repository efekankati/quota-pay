import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { generateBillId, isValidBillId } from '../src/utils/billId';

// 1. High-entropy bill ID generation & legacy compatibility
const idA = generateBillId(1797934291015);
const idB = generateBillId(1797934291015);
assert.match(idA, /^bill_1797934291015_[0-9a-f]{16}$/, 'new bill IDs must include 64-bit hex entropy');
assert.notEqual(idA, idB, 'two bill IDs generated in the same millisecond must differ');
assert.equal(isValidBillId(idA), true, 'new bill ID must pass validation');
assert.equal(isValidBillId('bill_1797934291015'), true, 'legacy timestamp bill ID must remain valid');
assert.equal(isValidBillId('bad/id; DROP TABLE bills;'), false, 'unsafe bill IDs must be rejected');
assert.equal(isValidBillId('ab'), false, 'too-short IDs must be rejected');

// 2. Verify Edge Functions and migration contract exist and contain required hardening guards
const root = path.resolve(__dirname, '..');
const migration = fs.readFileSync(
  path.join(root, 'supabase/migrations/20261222000002_security_advisor_hardening.sql'),
  'utf8'
);

assert.match(
  migration,
  /DROP POLICY IF EXISTS "Public read receipt images" ON storage\.objects/i,
  'migration must drop broad receipt-images SELECT policy'
);
assert.match(
  migration,
  /DROP POLICY IF EXISTS "Allow update encrypted account" ON public\.quota_accounts/i,
  'migration must drop USING (true) update policy on quota_accounts'
);
assert.match(
  migration,
  /DROP POLICY IF EXISTS "Allow anon read and insert on bills" ON public\.bills/i,
  'migration must drop permissive bills ALL policy'
);
assert.match(
  migration,
  /DROP POLICY IF EXISTS "Allow update bills for owner or guest claim" ON public\.bills/i,
  'migration must drop permissive bills UPDATE policy'
);
assert.match(
  migration,
  /DROP POLICY IF EXISTS "Allow anon read, insert, update on bill_splits" ON public\.bill_splits/i,
  'migration must drop permissive bill_splits ALL policy'
);
assert.match(
  migration,
  /REVOKE ALL ON FUNCTION public\.get_organizer_payout_details\(TEXT\) FROM anon;/i,
  'migration must revoke anon execute on get_organizer_payout_details'
);
assert.match(
  migration,
  /REVOKE ALL ON FUNCTION public\.get_organizer_payout_details\(TEXT\) FROM authenticated;/i,
  'migration must revoke authenticated execute on get_organizer_payout_details'
);
const migrationSqlOnly = migration
  .split(/\r?\n/)
  .filter((line) => !line.trim().startsWith('--'))
  .join('\n');

assert.doesNotMatch(
  migrationSqlOnly,
  /pg_net/i,
  'migration must not attempt to modify supabase-managed pg_net extension'
);

// 3. Verify client payout lookup routes through Edge Function (no direct RPC)
const payoutService = fs.readFileSync(
  path.join(root, 'src/services/sync/PayoutSyncService.ts'),
  'utf8'
);
assert.match(payoutService, /functions\.invoke\('get-payout-details'/);
assert.doesNotMatch(payoutService, /\.rpc\('get_organizer_payout_details'/);

// 4. Verify client guest claim flow routes through Edge Function & owners set organizer_id
const billSync = fs.readFileSync(
  path.join(root, 'src/services/sync/BillSyncService.ts'),
  'utf8'
);
assert.match(billSync, /functions\.invoke\('guest-bill-sync'/);
assert.match(billSync, /action:\s*'claim_or_update'/);
assert.match(billSync, /action:\s*'fetch_bill'/);
assert.match(billSync, /action:\s*'fetch_bill_by_split'/);
assert.match(billSync, /action:\s*'mark_split_paid'/);
assert.match(billSync, /organizer_id:\s*resolvedOrganizerId/);

console.log('✓ Security advisor hardening checks passed (bill IDs, migration guards, Edge Function routing).');
