/**
 * test_groq_parsing.mjs
 *
 * Standalone test script for the groqService.js JSON parsing fix.
 * Tests extractJson in isolation (cases 1-5, 7) and analyzeWithGroq
 * end-to-end against the live Groq API (case 6).
 *
 * Run from the backend directory:
 *   node test_groq_parsing.mjs
 *
 * Case 6 (live API) requires GROQ_API_KEY in backend/.env or the environment.
 * All other cases run offline.
 */

import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

// ── Load .env manually so the script works without dotenv as a dep ─────────
const __dirname = path.dirname(fileURLToPath(import.meta.url));
try {
  const envText = readFileSync(path.join(__dirname, '.env'), 'utf8');
  for (const line of envText.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!process.env[key]) process.env[key] = val;
  }
} catch {
  // .env not found — live test will be skipped
}

// ── Inline extractJson (mirrors the implementation in groqService.js) ──────
// We inline here so this file can run without importing the full service
// (which requires config/env.js and other backend dependencies).
// If you change extractJson in groqService.js, update this copy too.

function extractJson(raw) {
  if (!raw || typeof raw !== 'string') {
    return { parsed: null, truncated: false, parseError: 'empty input' };
  }

  // Strip markdown fences
  const stripped = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();

  // Direct parse — happy path
  try {
    const parsed = JSON.parse(stripped);
    return { parsed, truncated: false, parseError: null };
  } catch {
    // Fall through
  }

  // Balanced-brace scanner
  let start = -1;
  let depth = 0;
  let inString = false;
  let i = 0;

  while (i < stripped.length) {
    const ch = stripped[i];

    if (inString) {
      if (ch === '\\') { i += 2; continue; }
      if (ch === '"')  { inString = false; }
      i++;
      continue;
    }

    if (ch === '"') { inString = true; i++; continue; }

    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}') {
      if (depth > 0) {
        depth--;
        if (depth === 0 && start !== -1) {
          const candidate = stripped.slice(start, i + 1);
          try {
            const parsed = JSON.parse(candidate);
            return { parsed, truncated: false, parseError: null };
          } catch (e) {
            return { parsed: null, truncated: false, parseError: e.message };
          }
        }
      }
    }
    i++;
  }

  if (depth > 0 && start !== -1) {
    return { parsed: null, truncated: true, parseError: 'unclosed JSON object' };
  }
  return { parsed: null, truncated: false, parseError: 'no JSON object found in response' };
}

// ── Inline validateAndCoerce (mirrors groqService.js) ─────────────────────

function validateAndCoerce(obj) {
  if (!obj || typeof obj !== 'object') return null;
  return {
    report_type:        typeof obj.report_type === 'string' ? obj.report_type : 'Unknown',
    patient_name:       obj.patient_name  || null,
    report_date:        obj.report_date   || null,
    lab_name:           obj.lab_name      || null,
    summary:            typeof obj.summary === 'string' && obj.summary.trim()
                          ? obj.summary.trim()
                          : null,
    test_results:       Array.isArray(obj.test_results)
      ? obj.test_results.map(r => ({
          test_name:          String(r.test_name || '').trim(),
          value:              String(r.value      || '').trim(),
          unit:               r.unit            || null,
          reference_range:    r.reference_range || null,
          reported_flag:      r.reported_flag   || null,
          needs_verification: Boolean(r.needs_verification),
        })).filter(r => r.test_name)
      : [],
    needs_verification: Boolean(obj.needs_verification),
    parse_warnings:     Array.isArray(obj.parse_warnings) ? obj.parse_warnings : [],
  };
}

// ── Test runner ────────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (e) {
    console.log(`  FAIL  ${name}`);
    console.log(`        ${e.message}`);
    failed++;
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// ── Case 1: Valid plain JSON ───────────────────────────────────────────────
test('Case 1 — valid plain JSON', () => {
  const input = '{"report_type":"CBC","test_results":[],"needs_verification":false,"parse_warnings":[]}';
  const { parsed, truncated, parseError } = extractJson(input);
  assert(parsed !== null,            `expected parsed object, got null (parseError=${parseError})`);
  assert(truncated === false,        `expected truncated=false, got ${truncated}`);
  assert(parsed.report_type === 'CBC', `expected report_type=CBC, got ${parsed.report_type}`);
  assert(Array.isArray(parsed.test_results), 'expected test_results array');
});

// ── Case 2: JSON surrounded by explanatory text ───────────────────────────
test('Case 2 — JSON surrounded by explanatory text', () => {
  const json = '{"report_type":"Lipid Profile","test_results":[{"test_name":"Cholesterol","value":"180","unit":"mg/dL","reference_range":"<200","reported_flag":null,"needs_verification":false}],"needs_verification":false,"parse_warnings":[]}';
  const input = `Here is the extracted data as requested:\n\n${json}\n\nI hope this helps you understand the report.`;
  const { parsed, truncated, parseError } = extractJson(input);
  assert(parsed !== null,                   `scanner failed to find JSON (parseError=${parseError})`);
  assert(truncated === false,               `expected truncated=false`);
  assert(parsed.report_type === 'Lipid Profile', `wrong report_type: ${parsed.report_type}`);
  assert(parsed.test_results.length === 1,       `expected 1 test result, got ${parsed.test_results.length}`);
});

// ── Case 3: Markdown-fenced JSON ──────────────────────────────────────────
test('Case 3 — markdown-fenced JSON', () => {
  const json = '{"report_type":"Thyroid","test_results":[],"needs_verification":false,"parse_warnings":[]}';
  const input = '```json\n' + json + '\n```';
  const { parsed, truncated, parseError } = extractJson(input);
  assert(parsed !== null,              `fence stripping failed (parseError=${parseError})`);
  assert(truncated === false,          `expected truncated=false`);
  assert(parsed.report_type === 'Thyroid', `wrong report_type: ${parsed.report_type}`);
});

// Also test plain ``` fences (no "json" label)
test('Case 3b — markdown-fenced JSON (plain fence)', () => {
  const json = '{"report_type":"LFT","test_results":[],"needs_verification":false,"parse_warnings":[]}';
  const input = '```\n' + json + '\n```';
  const { parsed, truncated, parseError } = extractJson(input);
  assert(parsed !== null,            `plain fence stripping failed (parseError=${parseError})`);
  assert(parsed.report_type === 'LFT', `wrong report_type: ${parsed.report_type}`);
});

// ── Case 4: Malformed JSON ────────────────────────────────────────────────
test('Case 4 — malformed JSON (balanced braces, invalid content)', () => {
  // Balanced braces but invalid content — scanner finds the block, parse fails
  const input = '{"report_type":"CBC","test_results":[}';
  const { parsed, truncated, parseError } = extractJson(input);
  // The braces ARE balanced (one { and one } at depth transitions),
  // so truncated should be false; parsed should be null.
  assert(parsed === null,      `expected null for malformed JSON, got object`);
  assert(truncated === false,  `expected truncated=false for malformed JSON, got ${truncated}`);
  assert(parseError !== null,  `expected a parseError description`);
});

// ── Case 5: Truncated response ────────────────────────────────────────────
test('Case 5 — truncated response (unclosed JSON object)', () => {
  // No closing } — depth never returns to 0
  const input = '{"report_type":"CBC","test_results":[{"test_name":"Hemoglobin","value":"13.5"';
  const { parsed, truncated, parseError } = extractJson(input);
  assert(parsed === null,     `expected null for truncated input`);
  assert(truncated === true,  `expected truncated=true, got ${truncated}`);
  assert(parseError === 'unclosed JSON object', `expected parseError=unclosed JSON object, got "${parseError}"`);
});

// ── Case 7: Null summary through validateAndCoerce ────────────────────────
// (Case 6 — live API — runs after the unit tests)
test('Case 7 — null summary passes through validateAndCoerce', () => {
  const obj = {
    report_type:        'CBC',
    patient_name:       null,
    report_date:        null,
    lab_name:           null,
    summary:            null,
    test_results:       [
      { test_name: 'Hemoglobin', value: '13.5', unit: 'g/dL', reference_range: '12.0-16.0', reported_flag: null, needs_verification: false },
    ],
    needs_verification: false,
    parse_warnings:     [],
  };
  const result = validateAndCoerce(obj);
  assert(result !== null,              'validateAndCoerce returned null');
  assert(result.summary === null,      `expected summary=null, got "${result.summary}"`);
  assert(result.report_type === 'CBC', `expected report_type=CBC`);
  assert(result.test_results.length === 1, `expected 1 test result`);
});

// Also test: non-empty summary is preserved after trim
test('Case 7b — non-empty summary is preserved by validateAndCoerce', () => {
  const obj = {
    report_type: 'CBC', patient_name: null, report_date: null, lab_name: null,
    summary: '  1. OVERVIEW\nThis is a CBC.  ',
    test_results: [], needs_verification: false, parse_warnings: [],
  };
  const result = validateAndCoerce(obj);
  assert(result.summary === '1. OVERVIEW\nThis is a CBC.', `unexpected summary: "${result.summary}"`);
});

// ── Extra edge cases ──────────────────────────────────────────────────────

test('Edge — braces inside string values do not confuse depth counter', () => {
  // The summary value contains { and } but they must not affect depth counting
  const json = JSON.stringify({
    report_type:        'Other',
    patient_name:       null,
    report_date:        null,
    lab_name:           null,
    summary:            'Result: {high} and {low} values noted.',
    test_results:       [],
    needs_verification: false,
    parse_warnings:     [],
  });
  const input = `Some preamble text. ${json} Some trailing text.`;
  const { parsed, truncated, parseError } = extractJson(input);
  assert(parsed !== null,   `failed with braces in string values (parseError=${parseError})`);
  assert(truncated === false, 'unexpected truncated=true');
  assert(parsed.summary === 'Result: {high} and {low} values noted.', `summary mangled: ${parsed.summary}`);
});

test('Edge — escaped quotes inside string values', () => {
  const json = JSON.stringify({
    report_type: 'Other', patient_name: null, report_date: null, lab_name: null,
    summary: 'Doctor said "normal".',
    test_results: [], needs_verification: false, parse_warnings: [],
  });
  const { parsed } = extractJson(json);
  assert(parsed !== null, 'failed on escaped quote in string');
  assert(parsed.summary === 'Doctor said "normal".', `summary wrong: ${parsed.summary}`);
});

test('Edge — empty string input', () => {
  const { parsed, truncated, parseError } = extractJson('');
  assert(parsed === null,          'expected null for empty string');
  assert(truncated === false,      'expected truncated=false for empty input');
  assert(parseError === 'empty input', `expected "empty input", got "${parseError}"`);
});

test('Edge — null input', () => {
  const { parsed, truncated } = extractJson(null);
  assert(parsed === null,     'expected null for null input');
  assert(truncated === false, 'expected truncated=false for null input');
});

// ── Summary of offline tests ──────────────────────────────────────────────
console.log('');
console.log(`Offline tests: ${passed} passed, ${failed} failed`);
console.log('');

// ── Case 6: Live Groq API — large CBC report ───────────────────────────────
const GROQ_API_KEY = process.env.GROQ_API_KEY;
if (!GROQ_API_KEY) {
  console.log('Case 6 — live API (large CBC)   SKIP  (no GROQ_API_KEY in environment)');
  console.log('');
} else {
  console.log('Case 6 — live API (large CBC)   running…');

  // Synthetic CBC OCR text with 18 test results — exercises both extraction
  // and summary generation without using real patient data.
  const SYNTHETIC_CBC = `
COMPLETE BLOOD COUNT (CBC)
Lab: SynthLab Diagnostics
Patient: Test Patient
Date: 01/01/2025
Ref Doctor: Dr. Smith

TEST                      RESULT    UNIT       REFERENCE RANGE   FLAG
-------------------------------------------------------------------
WBC (White Blood Cells)   11.2      10^3/uL    4.0 - 11.0        H
RBC (Red Blood Cells)     4.50      10^6/uL    4.20 - 5.40
Hemoglobin                13.2      g/dL       12.0 - 16.0
Hematocrit                39.5      %          36.0 - 46.0
MCV                       87.8      fL         80.0 - 100.0
MCH                       29.3      pg         27.0 - 33.0
MCHC                      33.4      g/dL       32.0 - 36.0
RDW                       13.1      %          11.5 - 14.5
Platelets                 148       10^3/uL    150 - 400          L
MPV                        8.4      fL          7.5 - 12.5
Neutrophils               72.3      %          40.0 - 75.0
Lymphocytes               18.6      %          20.0 - 45.0        L
Monocytes                  7.1      %           2.0 - 10.0
Eosinophils                1.6      %           1.0 -  6.0
Basophils                  0.4      %           0.0 -  1.0
Absolute Neutrophils       8.1      10^3/uL    1.8 - 7.7          H
Absolute Lymphocytes       2.1      10^3/uL    1.0 - 4.8
Absolute Monocytes         0.8      10^3/uL    0.2 - 1.0

-------------------------------------------------------------------
Report verified by Lab Director.
`;

  try {
    // Dynamically import analyzeWithGroq — requires backend env to be loaded
    // (we already loaded .env above)
    const groqModule = await import('./src/services/groqService.js');
    const result = await groqModule.analyzeWithGroq(SYNTHETIC_CBC, 'blood_test');

    if (!result.success) {
      console.log(`  FAIL  Case 6 — live API returned error: ${result.error}`);
      failed++;
    } else {
      const d = result.data;
      let livePass = true;
      const checks = [];

      if (!d.report_type || d.report_type === 'Unknown') {
        checks.push(`report_type unexpectedly "Unknown"`);
        livePass = false;
      }
      if (!Array.isArray(d.test_results) || d.test_results.length < 10) {
        checks.push(`expected ≥10 test results, got ${d.test_results?.length}`);
        livePass = false;
      }
      // Check flagged items are present (WBC=H, Platelets=L, Absolute Neutrophils=H)
      const flagged = d.test_results.filter(t => t.reported_flag);
      if (flagged.length < 2) {
        checks.push(`expected ≥2 flagged results, got ${flagged.length}`);
        livePass = false;
      }
      // summary may be null (the schema allows it) but we expect it for a CBC
      if (d.summary === null) {
        checks.push('summary is null (non-fatal, schema allows it)');
        // Not a hard failure — the schema permits null
      }
      if (!result.model) {
        checks.push('model field missing');
        livePass = false;
      }

      if (livePass) {
        console.log(`  PASS  Case 6 — live API (large CBC)`);
        console.log(`        report_type=${d.report_type}, tests=${d.test_results.length}, flagged=${flagged.length}, summary=${d.summary ? 'yes' : 'null'}, model=${result.model}`);
        passed++;
      } else {
        console.log(`  FAIL  Case 6 — live API checks failed:`);
        for (const c of checks) console.log(`        • ${c}`);
        failed++;
      }
    }
  } catch (err) {
    console.log(`  FAIL  Case 6 — exception: ${err.message}`);
    failed++;
  }
}

// ── Final summary ─────────────────────────────────────────────────────────
console.log('');
const total = passed + failed;
console.log(`Total: ${passed}/${total} passed${failed > 0 ? `, ${failed} FAILED` : ' — all tests passing'}`);
process.exit(failed > 0 ? 1 : 0);
