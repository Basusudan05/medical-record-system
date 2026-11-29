const BASE = 'https://medical-record-system-1.onrender.com';

// Check health — should show new log line if server.js was redeployed
const h = await fetch(`${BASE}/api/health`);
const hj = await h.json();
console.log('Health:', JSON.stringify(hj));

// Try to get the exact error body from /file to distinguish route handler vs Express 404
const t = 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890';
const r = '00000000-0000-0000-0000-000000000000';
const f = await fetch(`${BASE}/api/qr/file/${t}/${r}`);
const fj = await f.json().catch(e => ({ raw: e.message }));
console.log('/file status:', f.status);
console.log('/file body:', JSON.stringify(fj));

// Check a known-working route
const s = await fetch(`${BASE}/api/qr/scan/${t}`);
const sj = await s.json();
console.log('/scan status:', s.status, '→', sj.error || sj.success);

// Check what /api/qr/file returns with no further path (should be 404 route not found)
const f2 = await fetch(`${BASE}/api/qr/file`);
const f2j = await f2.json().catch(() => ({}));
console.log('/file (no path) status:', f2.status, '→', JSON.stringify(f2j).slice(0,80));
