/**
 * AiReportModal – getStatus() unit tests
 *
 * Run with:  npx vitest run  (from the frontend directory)
 *
 * getStatus is an inner function of the component. We replicate it here
 * verbatim so it can be unit-tested in isolation without mounting React.
 * Any change to the function in AiReportModal.jsx must be mirrored here.
 */

import { describe, it, expect } from 'vitest';

// ── Replicated getStatus logic (kept in sync with AiReportModal.jsx) ────────
function getStatus({ reported_flag, value, reference_range }) {
  if (reported_flag) {
    const f = reported_flag.toUpperCase().trim();
    if (['H', 'HIGH', 'HH', 'CRITICAL HIGH', 'PANIC HIGH'].includes(f)) return 'high';
    if (['L', 'LOW',  'LL', 'CRITICAL LOW',  'PANIC LOW' ].includes(f)) return 'low';
    if (['A', 'ABNORMAL', '*', '!'].includes(f))                         return 'high';
    return null;
  }

  if (!reference_range || !value) return null;

  const numVal = parseFloat(String(value).replace(/,/g, '').trim());
  if (isNaN(numVal)) return null;

  const range = reference_range.trim().replace(/\s+/g, ' ');

  const boundedMatch = range.match(/^([\d.]+)\s*[-–—−]\s*([\d.]+)$/);
  if (boundedMatch) {
    const lo = parseFloat(boundedMatch[1]);
    const hi = parseFloat(boundedMatch[2]);
    if (isNaN(lo) || isNaN(hi)) return null;
    if (numVal < lo) return 'low';
    if (numVal > hi) return 'high';
    return 'normal';
  }

  const ltMatch = range.match(/^<\s*([\d.]+)$/);
  if (ltMatch) {
    const limit = parseFloat(ltMatch[1]);
    if (isNaN(limit)) return null;
    return numVal >= limit ? 'high' : 'normal';
  }

  const lteMatch = range.match(/^<=\s*([\d.]+)$/);
  if (lteMatch) {
    const limit = parseFloat(lteMatch[1]);
    if (isNaN(limit)) return null;
    return numVal > limit ? 'high' : 'normal';
  }

  const gtMatch = range.match(/^>\s*([\d.]+)$/);
  if (gtMatch) {
    const limit = parseFloat(gtMatch[1]);
    if (isNaN(limit)) return null;
    return numVal <= limit ? 'low' : 'normal';
  }

  const gteMatch = range.match(/^>=\s*([\d.]+)$/);
  if (gteMatch) {
    const limit = parseFloat(gteMatch[1]);
    if (isNaN(limit)) return null;
    return numVal < limit ? 'low' : 'normal';
  }

  return null;
}
// ────────────────────────────────────────────────────────────────────────────

describe('getStatus — reported_flag (highest priority)', () => {
  it('H → high', () => expect(getStatus({ reported_flag: 'H', value: '20', reference_range: '4.0 - 15.0' })).toBe('high'));
  it('HIGH → high', () => expect(getStatus({ reported_flag: 'HIGH' })).toBe('high'));
  it('HH → high', () => expect(getStatus({ reported_flag: 'HH' })).toBe('high'));
  it('CRITICAL HIGH → high', () => expect(getStatus({ reported_flag: 'CRITICAL HIGH' })).toBe('high'));
  it('PANIC HIGH → high', () => expect(getStatus({ reported_flag: 'PANIC HIGH' })).toBe('high'));
  it('L → low', () => expect(getStatus({ reported_flag: 'L' })).toBe('low'));
  it('LOW → low', () => expect(getStatus({ reported_flag: 'LOW' })).toBe('low'));
  it('LL → low', () => expect(getStatus({ reported_flag: 'LL' })).toBe('low'));
  it('CRITICAL LOW → low', () => expect(getStatus({ reported_flag: 'CRITICAL LOW' })).toBe('low'));
  it('PANIC LOW → low', () => expect(getStatus({ reported_flag: 'PANIC LOW' })).toBe('low'));
  it('ABNORMAL → high', () => expect(getStatus({ reported_flag: 'ABNORMAL' })).toBe('high'));
  it('* → high', () => expect(getStatus({ reported_flag: '*' })).toBe('high'));
  it('! → high', () => expect(getStatus({ reported_flag: '!' })).toBe('high'));
  it('A → high', () => expect(getStatus({ reported_flag: 'A' })).toBe('high'));
  it('mixed case h → high', () => expect(getStatus({ reported_flag: 'h' })).toBe('high'));
  it('mixed case low → low', () => expect(getStatus({ reported_flag: 'low' })).toBe('low'));
  it('unrecognised flag → null', () => expect(getStatus({ reported_flag: 'WNL' })).toBeNull());
  it('unrecognised flag REVIEW → null', () => expect(getStatus({ reported_flag: 'REVIEW' })).toBeNull());
});

describe('getStatus — X - Y bounded range', () => {
  it('value within range → normal', () => expect(getStatus({ value: '13.5', reference_range: '12.0 - 17.0' })).toBe('normal'));
  it('value at lower bound → normal', () => expect(getStatus({ value: '12.0', reference_range: '12.0 - 17.0' })).toBe('normal'));
  it('value at upper bound → normal', () => expect(getStatus({ value: '17.0', reference_range: '12.0 - 17.0' })).toBe('normal'));
  it('value below range → low', () => expect(getStatus({ value: '11.9', reference_range: '12.0 - 17.0' })).toBe('low'));
  it('value above range → high', () => expect(getStatus({ value: '17.1', reference_range: '12.0 - 17.0' })).toBe('high'));
  it('en-dash separator → normal', () => expect(getStatus({ value: '5.0', reference_range: '4.0–5.5' })).toBe('normal'));
  it('em-dash separator → low', () => expect(getStatus({ value: '3.9', reference_range: '4.0—5.5' })).toBe('low'));
  it('Indian comma-formatted value → normal', () => expect(getStatus({ value: '7,500', reference_range: '4000 - 11000' })).toBe('normal'));
  it('Indian comma-formatted low → low', () => expect(getStatus({ value: '3,999', reference_range: '4000 - 11000' })).toBe('low'));
  it('HbA1c normal range', () => expect(getStatus({ value: '5.6', reference_range: '4.0 - 5.6' })).toBe('normal'));
  it('HbA1c high', () => expect(getStatus({ value: '6.5', reference_range: '4.0 - 5.6' })).toBe('high'));
  it('TSH normal', () => expect(getStatus({ value: '2.14', reference_range: '0.27 - 4.20' })).toBe('normal'));
  it('TSH high', () => expect(getStatus({ value: '5.00', reference_range: '0.27 - 4.20' })).toBe('high'));
  it('TSH low', () => expect(getStatus({ value: '0.10', reference_range: '0.27 - 4.20' })).toBe('low'));
});

describe('getStatus — < X (strict upper bound)', () => {
  it('value below limit → normal', () => expect(getStatus({ value: '5.6', reference_range: '< 5.7' })).toBe('normal'));
  it('value at limit → high', () => expect(getStatus({ value: '5.7', reference_range: '< 5.7' })).toBe('high'));
  it('value above limit → high', () => expect(getStatus({ value: '6.5', reference_range: '< 5.7' })).toBe('high'));
  it('no space after < → still works', () => expect(getStatus({ value: '199', reference_range: '<200' })).toBe('normal'));
  it('LDL typical: value high', () => expect(getStatus({ value: '210', reference_range: '< 200' })).toBe('high'));
  it('LDL typical: value normal', () => expect(getStatus({ value: '150', reference_range: '< 200' })).toBe('normal'));
  it('fasting glucose: value at limit is high', () => expect(getStatus({ value: '100', reference_range: '< 100' })).toBe('high'));
});

describe('getStatus — <= X (inclusive upper bound)', () => {
  it('value at limit → normal', () => expect(getStatus({ value: '200', reference_range: '<= 200' })).toBe('normal'));
  it('value above limit → high', () => expect(getStatus({ value: '201', reference_range: '<= 200' })).toBe('high'));
  it('value below limit → normal', () => expect(getStatus({ value: '150', reference_range: '<= 200' })).toBe('normal'));
  it('no space: <=5.7 → works', () => expect(getStatus({ value: '5.8', reference_range: '<=5.7' })).toBe('high'));
});

describe('getStatus — > X (strict lower bound)', () => {
  it('value above limit → normal', () => expect(getStatus({ value: '61', reference_range: '> 60' })).toBe('normal'));
  it('value at limit → low', () => expect(getStatus({ value: '60', reference_range: '> 60' })).toBe('low'));
  it('value below limit → low', () => expect(getStatus({ value: '45', reference_range: '> 60' })).toBe('low'));
  it('no space: >40 → works', () => expect(getStatus({ value: '41', reference_range: '>40' })).toBe('normal'));
  it('eGFR typical: value low', () => expect(getStatus({ value: '55', reference_range: '> 60' })).toBe('low'));
  it('eGFR typical: value normal', () => expect(getStatus({ value: '75', reference_range: '> 60' })).toBe('normal'));
});

describe('getStatus — >= X (inclusive lower bound)', () => {
  it('value at limit → normal', () => expect(getStatus({ value: '60', reference_range: '>= 60' })).toBe('normal'));
  it('value above limit → normal', () => expect(getStatus({ value: '75', reference_range: '>= 60' })).toBe('normal'));
  it('value below limit → low', () => expect(getStatus({ value: '59', reference_range: '>= 60' })).toBe('low'));
  it('no space: >=40 → works', () => expect(getStatus({ value: '39', reference_range: '>=40' })).toBe('low'));
});

describe('getStatus — missing / invalid / unrecognised inputs', () => {
  it('no value → null', () => expect(getStatus({ value: null, reference_range: '4.0 - 5.5' })).toBeNull());
  it('empty string value → null', () => expect(getStatus({ value: '', reference_range: '4.0 - 5.5' })).toBeNull());
  it('non-numeric value → null', () => expect(getStatus({ value: 'Positive', reference_range: '4.0 - 5.5' })).toBeNull());
  it('value "—" → null', () => expect(getStatus({ value: '—', reference_range: '4.0 - 5.5' })).toBeNull());
  it('no reference_range → null', () => expect(getStatus({ value: '5.0', reference_range: null })).toBeNull());
  it('empty reference_range → null', () => expect(getStatus({ value: '5.0', reference_range: '' })).toBeNull());
  it('unrecognised range format → null', () => expect(getStatus({ value: '5.0', reference_range: 'Normal' })).toBeNull());
  it('range with text suffix → null', () => expect(getStatus({ value: '5.0', reference_range: '4.0 - 5.6 (Optimal)' })).toBeNull());
  it('no value and no range → null', () => expect(getStatus({ value: null, reference_range: null })).toBeNull());
  it('completely empty result → null', () => expect(getStatus({})).toBeNull());
  it('range NaN low bound → null', () => expect(getStatus({ value: '5.0', reference_range: 'abc - 10.0' })).toBeNull());
  it('range NaN high bound → null', () => expect(getStatus({ value: '5.0', reference_range: '4.0 - xyz' })).toBeNull());
  it('< with non-numeric limit → null', () => expect(getStatus({ value: '5.0', reference_range: '< abc' })).toBeNull());
  it('> with non-numeric limit → null', () => expect(getStatus({ value: '5.0', reference_range: '> xyz' })).toBeNull());
});

describe('getStatus — flag takes priority over range', () => {
  it('H flag overrides normal-range value', () =>
    expect(getStatus({ reported_flag: 'H', value: '5.0', reference_range: '4.0 - 6.0' })).toBe('high'));
  it('L flag overrides normal-range value', () =>
    expect(getStatus({ reported_flag: 'L', value: '5.0', reference_range: '4.0 - 6.0' })).toBe('low'));
});
