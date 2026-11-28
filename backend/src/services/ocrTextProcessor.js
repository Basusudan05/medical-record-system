/**
 * ocrTextProcessor.js
 *
 * Pure, synchronous text-postprocessing pipeline for printed medical reports.
 * No external calls, no AI, no mutations of numeric values.
 *
 * Design rules:
 *   • Never alter a number's value.
 *   • Never invent or remove medical data.
 *   • Mark genuinely ambiguous patterns with [?] inline.
 *   • When in doubt, leave the text alone.
 *   • The raw OCR text is ALWAYS preserved separately — this module only
 *     produces a cleaned copy.
 *
 * Usage:
 *   import { processOcrText } from './ocrTextProcessor.js';
 *   const { processedText, changes } = processOcrText(rawText, documentType);
 */

// ─────────────────────────────────────────────────────────────────────────────
// Known unit tokens (lowercase for matching).
// Used to detect value-unit merges like "13.2gm/dl" or "7500cells".
// ─────────────────────────────────────────────────────────────────────────────
const UNIT_PATTERNS = [
  // Volume / concentration
  'mg/dl', 'mg/l', 'mg/ml',
  'g/dl', 'g/l', 'g/ml', 'gm/dl', 'gm/l',
  'ug/dl', 'ug/ml', 'ug/l',
  'ng/dl', 'ng/ml', 'ng/l',
  'pg/ml', 'pg/dl',
  'iu/l', 'iu/ml', 'u/l', 'u/ml', 'mu/l', 'miu/ml', 'uiu/ml',
  'meq/l', 'mmol/l', 'umol/l', 'nmol/l',
  'mosm/kg',
  // Cell counts
  'cells/µl', 'cells/ul', 'cells/cumm', 'cells/mm3',
  '/µl', '/ul', '/cumm', '/mm3',
  'x10^3/µl', 'x10^3/ul', 'x10^9/l',
  'x10^6/µl', 'x10^6/ul', 'x10^12/l',
  '10^3/µl', '10^3/ul', '10^9/l',
  '10^6/µl', '10^6/ul', '10^12/l',
  // Percentage / ratio
  '%', 'fl', 'pg', 'g/g',
  // Time / enzyme
  'sec', 'seconds', 'min', 'minutes',
  // Misc
  'mm/hr', 'mm/hour', 'mm hg', 'mmhg',
  'miu/l', 'pmol/l', 'fmol/l',
  'ku/l', 'kat/l',
  'copies/ml',
];

// Build a single alternation regex from the unit list (longest first to avoid
// partial matches). Escape special regex chars in each unit string.
function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
const UNIT_REGEX_SRC = UNIT_PATTERNS
  .slice()
  .sort((a, b) => b.length - a.length)
  .map(escapeRegex)
  .join('|');

// ─────────────────────────────────────────────────────────────────────────────
// Section header vocabulary — lines matching these are treated as section
// headers and given a blank line above them.
// ─────────────────────────────────────────────────────────────────────────────
const SECTION_HEADER_PATTERNS = [
  /^HAEMATOLOGY\b/i,
  /^BIOCHEMISTRY\b/i,
  /^CLINICAL CHEMISTRY\b/i,
  /^LIPID PROFILE\b/i,
  /^LIVER FUNCTION/i,
  /^RENAL FUNCTION/i,
  /^KIDNEY FUNCTION/i,
  /^THYROID FUNCTION/i,
  /^THYROID PROFILE/i,
  /^COMPLETE BLOOD COUNT/i,
  /^CBC\b/i,
  /^COMPLETE URINE/i,
  /^URINE ROUTINE/i,
  /^URINALYSIS\b/i,
  /^COAGULATION\b/i,
  /^BLOOD GLUCOSE/i,
  /^DIABETES\b/i,
  /^IRON STUDIES/i,
  /^ELECTROLYTES\b/i,
  /^CARDIAC\b/i,
  /^HORMONE\b/i,
  /^IMMUNOLOGY\b/i,
  /^SEROLOGY\b/i,
  /^MICROBIOLOGY\b/i,
  /^RADIOLOGY\b/i,
  /^IMPRESSION\b/i,
  /^FINDINGS\b/i,
  /^CLINICAL FINDINGS/i,
  /^REPORT DETAILS/i,
  /^TEST RESULTS/i,
  /^PATIENT (INFORMATION|DETAILS|INFO)/i,
  /^REFERENCE (RANGE|INTERVAL|VALUES)/i,
];

// Lines that are entirely uppercase AND at least 4 chars are likely headers.
function looksLikeHeader(line) {
  const trimmed = line.trim();
  if (trimmed.length < 4) return false;
  if (SECTION_HEADER_PATTERNS.some(p => p.test(trimmed))) return true;
  // All-caps line of reasonable length (not a unit abbreviation)
  if (/^[A-Z][A-Z\s\-/()]+$/.test(trimmed) && trimmed.length >= 6) return true;
  return false;
}

// ─────────────────────────────────────────────────────────────────────────────
// Pass 1 — Normalise whitespace within each line
// ─────────────────────────────────────────────────────────────────────────────
function passNormaliseWhitespace(lines) {
  return lines.map(line =>
    line
      .replace(/\t/g, '  ')        // tabs → double space
      .replace(/ {3,}/g, '  ')     // 3+ spaces → 2 spaces
      .trim()
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Pass 2 — Remove junk-only lines
// A line is junk if it contains only punctuation, dashes, underscores, or
// is entirely blank after trimming. Keep blank lines (they carry structure).
// ─────────────────────────────────────────────────────────────────────────────
function passRemoveJunkLines(lines) {
  return lines.filter(line => {
    if (line === '') return true;  // preserve blank lines
    // A line that's nothing but punctuation / special chars / dashes
    if (/^[\s\-=_|.,:;*#@~^`'"/\\()[\]{}!?%&+<>]+$/.test(line)) return false;
    // Single isolated characters that are clearly OCR noise
    if (/^[^a-zA-Z0-9]$/.test(line)) return false;
    return true;
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Pass 3 — Fix Indian-format broken numbers
// OCR.space sometimes inserts spaces inside comma-separated numbers:
//   "7, 500"       → "7500"   (5-digit number context)
//   "1, 85, 000"   → "185000"
//   "13, 456"      → "13456"
// Rule: only collapse when the groups after the first comma are exactly 2 or 3
// digits — standard Indian / international comma grouping.
// ─────────────────────────────────────────────────────────────────────────────
function passFixBrokenNumbers(line) {
  // Match digits, optional comma+space, digits repeating
  // e.g. "1, 85, 000" or "7, 500"
  return line.replace(
    /(\d{1,3})(,\s*\d{2,3})+/g,
    match => match.replace(/,\s*/g, ',')
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Pass 4 — Restore value–unit spacing
// "13.2gm/dL" → "13.2 gm/dL"
// "7500cells/cumm" → "7500 cells/cumm"
// Match a number immediately followed (no space) by a known unit token.
// ─────────────────────────────────────────────────────────────────────────────
function passRestoreUnitSpacing(line) {
  const re = new RegExp(
    `(\\d)(${UNIT_REGEX_SRC})`,
    'gi'
  );
  return line.replace(re, '$1 $2');
}

// ─────────────────────────────────────────────────────────────────────────────
// Pass 5 — Fix Greek / special characters in unit context
// OCR.space commonly misreads µ (micro) as 'j', 'u', or 'p'.
//   "jL" in a cell-count context → "µL"
//   "uL"  → "µL"  (but only when preceded by a digit or /)
//   "u/L" → "U/L" (enzyme units — upper-case U)
// ─────────────────────────────────────────────────────────────────────────────
function passFixSpecialChars(line) {
  // "jL" or "jl" after digit → µL
  line = line.replace(/(\d\s?)jl\b/gi, (m, pre) => `${pre}µL`);
  line = line.replace(/\/jl\b/gi, '/µL');

  // Standalone "ul" or "uL" after digit or "/" → µL
  // Avoid replacing real words: only act when immediately after digit or /
  line = line.replace(/([\d/])\s*[uU][lL]\b/g, (m, pre) => `${pre}µL`);

  // "u/L" or "U/L" enzyme units — ensure uppercase U
  line = line.replace(/\bu\/[lL]\b/g, 'U/L');
  line = line.replace(/\bU\/[lL]\b/g, 'U/L');

  // "mU/L" or "mu/L" → mU/L
  line = line.replace(/\b[mM][uU]\/[lL]\b/g, 'mU/L');

  // "IU/L" normalisation
  line = line.replace(/\b[iI][uU]\/[lL]\b/g, 'IU/L');
  line = line.replace(/\b[iI][uU]\/[mM][lL]\b/g, 'IU/mL');

  return line;
}

// ─────────────────────────────────────────────────────────────────────────────
// Pass 6 — Normalise reference range separators
// Various dash / hyphen characters used: – — − ‐ ‑ -
// Normalise to a simple ASCII hyphen with spaces: " - "
// Only act on patterns that look like a numeric range.
// ─────────────────────────────────────────────────────────────────────────────
function passNormaliseRangeSeparator(line) {
  // Numeric range: digits (optional decimal) followed by some dash, then digits
  return line.replace(
    /(\d\.?\d*)\s*[–—−‐‑-]+\s*(\d)/g,
    '$1 - $2'
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Pass 7 — Flag suspicious tokens
// Tokens that are likely misread but cannot be safely auto-corrected are tagged
// with [?] so the user knows to verify them.
// Triggers:
//   • A standalone single letter between two numbers on the same line
//     (likely a misread separator or decimal point)
//   • A line containing "l" (lowercase L) in a numeric context where "1" was
//     intended — only when the entire token is "l" or "l," surrounded by digits
// ─────────────────────────────────────────────────────────────────────────────
function passFlagSuspiciousTokens(line) {
  // Single lowercase L between digits: "13 l 5" → "13 [?]l[?] 5"
  line = line.replace(/(\d)\s+l\s+(\d)/gi, '$1 [?] $2');

  // "O" (capital O) standing alone between numbers — likely "0"
  line = line.replace(/(\d)\s+O\s+(\d)/g, '$1 [?]0[?] $2');

  return line;
}

// ─────────────────────────────────────────────────────────────────────────────
// Pass 8 — Section header spacing
// Insert a blank line above any line that looks like a report section header,
// unless one is already present.
// ─────────────────────────────────────────────────────────────────────────────
function passSectionHeaderSpacing(lines) {
  const result = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (looksLikeHeader(line)) {
      // Ensure a blank line before the header (but don't double-blank)
      if (result.length > 0 && result[result.length - 1] !== '') {
        result.push('');
      }
    }
    result.push(line);
  }
  return result;
}

// ─────────────────────────────────────────────────────────────────────────────
// Pass 9 — Table row normalisation
// Lines that look like a data row (3+ whitespace-separated tokens where at
// least one token contains digits) get their internal spacing normalised to a
// consistent double-space between columns.
// ─────────────────────────────────────────────────────────────────────────────
function passTableRowNormalise(line) {
  // Only attempt if the line has 2+ spaces (suggesting columns)
  if (!/\s{2,}/.test(line)) return line;

  const tokens = line.split(/\s{2,}/).map(t => t.trim()).filter(Boolean);
  if (tokens.length < 3) return line;

  // At least one token should be numeric / contain a digit
  const hasNumeric = tokens.some(t => /\d/.test(t));
  if (!hasNumeric) return line;

  return tokens.join('  ');
}

// ─────────────────────────────────────────────────────────────────────────────
// Pass 10 — Page break label
// Replace raw OCR page separators with a clean visual label.
// ─────────────────────────────────────────────────────────────────────────────
function passPageBreakLabel(text) {
  // Match our own separator inserted in ocrService.js
  return text.replace(
    /\n{0,2}---\s*Page break\s*---\n{0,2}/gi,
    '\n\n────────────────────────────────\n'
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Main export
// ─────────────────────────────────────────────────────────────────────────────

/**
 * processOcrText
 *
 * Runs the full postprocessing pipeline on raw OCR text.
 *
 * @param {string} rawText      - Raw string from OCR.space
 * @param {string} documentType - 'blood_report' | 'xray' | 'prescription' | …
 * @returns {{ processedText: string, changeCount: number }}
 */
export function processOcrText(rawText, documentType = 'other') {
  if (!rawText || typeof rawText !== 'string') {
    return { processedText: '', changeCount: 0 };
  }

  // ── Pass 10 (page breaks) works on the full string before splitting ──
  let text = passPageBreakLabel(rawText);

  // ── Split into lines for per-line passes ────────────────────────────
  let lines = text.split('\n');

  // ── Pass 1 ──
  lines = passNormaliseWhitespace(lines);

  // ── Pass 2 ──
  lines = passRemoveJunkLines(lines);

  // ── Passes 3–7 (per-line transforms) ────────────────────────────────
  lines = lines.map(line => {
    let l = line;
    if (l === '') return l;             // skip blank separator lines
    l = passFixBrokenNumbers(l);
    l = passRestoreUnitSpacing(l);
    l = passFixSpecialChars(l);
    l = passNormaliseRangeSeparator(l);
    l = passFlagSuspiciousTokens(l);
    l = passTableRowNormalise(l);
    return l;
  });

  // ── Pass 8 (requires full line array) ───────────────────────────────
  lines = passSectionHeaderSpacing(lines);

  // ── Rejoin ───────────────────────────────────────────────────────────
  // Collapse runs of 3+ blank lines into at most 2 blank lines
  const finalText = lines
    .join('\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();

  // Simple diff count: number of characters changed
  const changeCount = finalText === rawText.trim() ? 0 :
    [...finalText].filter((c, i) => c !== (rawText[i] ?? '')).length;

  return { processedText: finalText, changeCount };
}

/**
 * selectOcrEngine
 *
 * Returns the best OCR.space engine number for the given document type.
 *
 *   Engine 1 — High-accuracy printed / typed text.
 *              Best for: lab reports, blood tests, radiology reports, discharge
 *              summaries — anything machine-printed.
 *
 *   Engine 3 — Handwriting + printed text hybrid.
 *              Best for: handwritten prescriptions where the doctor's script
 *              must be read.
 *
 * @param {string} documentType
 * @returns {1 | 3}
 */
export function selectOcrEngine(documentType) {
  if (documentType === 'prescription') return 3;
  // blood_report, xray, discharge, other → printed text engine
  return 1;
}
