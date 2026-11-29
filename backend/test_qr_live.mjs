/**
 * End-to-end QR flow test against the live Render backend.
 * Uses the actual auth token from .env — requires SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY to create a test session.
 *
 * Run: node --use-system-ca test_qr_live.mjs
 */
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
dotenv.config();

const BASE = 'https://medical-record-system-1.onrender.com';
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

let pass = 0, fail = 0;
function check(label, value, got) {
  if (value) { console.log(`  ✓  ${label}`); pass++; }
  else        { console.log(`  ✗  FAIL: ${label} — got: ${JSON.stringify(got)}`); fail++; }
}

async function req(url, opts = {}) {
  const r = await fetch(url, opts);
  let body;
  try { body = await r.json(); } catch { body = { _raw: await r.text?.() }; }
  return { status: r.status, body };
}

// ── 1. Get a real patient user and their records ──────────────────────────
console.log('\n── Setup: find a patient and their records ──');
const { data: patients } = await supabase
  .from('profiles')
  .select('id, full_name, email')
  .eq('role', 'patient')
  .limit(1)
  .single();

if (!patients) {
  console.error('No patient found in DB — cannot run live test.');
  process.exit(1);
}
console.log(`  Patient: ${patients.full_name} (${patients.email})`);

const { data: records } = await supabase
  .from('medical_records')
  .select('id, document_name, file_path')
  .eq('patient_id', patients.id)
  .not('file_path', 'is', null)
  .limit(2);

if (!records || records.length === 0) {
  console.error('No medical records with files found for this patient.');
  process.exit(1);
}
console.log(`  Records: ${records.map(r => r.document_name).join(', ')}`);

// ── 2. Sign in as that patient to get a JWT ───────────────────────────────
// Use the admin API to get a session token for this user
const { data: sessionData, error: sessionErr } = await supabase.auth.admin.generateLink({
  type: 'magiclink',
  email: patients.email,
});

// Alternative: get the token directly from a known test session
// For CI we use the service role to call the generate endpoint on behalf of the user
// by injecting a fake-but-valid JWT structure — but that won't pass our auth middleware.
// Instead, insert a qr_token directly and test /scan and /file.

console.log('\n── Direct DB test: insert a token and probe /scan + /file ──');

// Generate a token manually
import crypto from 'crypto';
const rawToken = crypto.randomBytes(32).toString('hex');
const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
const recordIds = records.map(r => r.id);

const { data: inserted, error: insertErr } = await supabase
  .from('qr_tokens')
  .insert({
    patient_id: patients.id,
    token_hash: tokenHash,
    record_ids: recordIds,
    expires_at: expiresAt,
  })
  .select('id')
  .single();

if (insertErr) {
  console.error('Could not insert test token:', insertErr.message);
  process.exit(1);
}
console.log(`  Token inserted: ${inserted.id}`);

// ── 3. Test /api/qr/scan/:token ───────────────────────────────────────────
console.log('\n── Test: GET /api/qr/scan/:token ──');
const scan = await req(`${BASE}/api/qr/scan/${rawToken}`);
console.log(`  Status: ${scan.status}`);
check('scan returns 200',          scan.status === 200,       scan.status);
check('scan.success = true',       scan.body.success === true, scan.body);
check('scan has records array',    Array.isArray(scan.body.records), scan.body);
check('scan record count matches', scan.body.records?.length === recordIds.length, scan.body.records?.length);
check('scan has patientName',      !!scan.body.patientName,  scan.body.patientName);

// ── 4. Test /api/qr/file/:token/:recordId (view) ─────────────────────────
console.log('\n── Test: GET /api/qr/file/:token/:recordId (view) ──');
const fileView = await req(`${BASE}/api/qr/file/${rawToken}/${recordIds[0]}`);
console.log(`  Status: ${fileView.status}`);
check('file view returns 200',       fileView.status === 200,          fileView.status);
check('file view has signedUrl',     !!fileView.body.signedUrl,        fileView.body.signedUrl?.slice(0,40));
check('file view signedUrl is HTTPS',fileView.body.signedUrl?.startsWith('https://'), fileView.body.signedUrl?.slice(0,20));
check('file view has fileName',      !!fileView.body.fileName,         fileView.body.fileName);

// ── 5. Test /api/qr/file/:token/:recordId?download=true ──────────────────
console.log('\n── Test: GET /api/qr/file/:token/:recordId?download=true ──');
const fileDl = await req(`${BASE}/api/qr/file/${rawToken}/${recordIds[0]}?download=true`);
console.log(`  Status: ${fileDl.status}`);
check('file download returns 200',      fileDl.status === 200,         fileDl.status);
check('file download has signedUrl',    !!fileDl.body.signedUrl,       fileDl.body.signedUrl?.slice(0,40));

// ── 6. Test unshared record is rejected ───────────────────────────────────
console.log('\n── Test: unshared record is rejected ──');
const fakeId = '11111111-1111-1111-1111-111111111111';
const badRec = await req(`${BASE}/api/qr/file/${rawToken}/${fakeId}`);
check('unshared record → 403',  badRec.status === 403, badRec.status);

// ── 7. Test revocation ────────────────────────────────────────────────────
console.log('\n── Test: revoke + verify access denied ──');
await supabase.from('qr_tokens').update({ revoked_at: new Date().toISOString() }).eq('id', inserted.id);
const revokedScan = await req(`${BASE}/api/qr/scan/${rawToken}`);
check('revoked scan → 410',       revokedScan.status === 410, revokedScan.status);
const revokedFile = await req(`${BASE}/api/qr/file/${rawToken}/${recordIds[0]}`);
check('revoked file → 404 or 410',revokedFile.status === 410 || revokedFile.status === 404, revokedFile.status);

// ── Cleanup ───────────────────────────────────────────────────────────────
await supabase.from('qr_tokens').delete().eq('id', inserted.id);
await supabase.from('access_logs').delete().eq('qr_token_id', inserted.id);

// ── Summary ───────────────────────────────────────────────────────────────
console.log(`\n${'─'.repeat(44)}`);
console.log(`${pass + fail} checks: ${pass} passed / ${fail} failed`);
if (fail === 0) {
  console.log('\nALL CHECKS PASSED — View and Download work correctly ✓');
} else {
  console.log('\nSOME CHECKS FAILED');
  process.exit(1);
}
