import { useEffect } from 'react';
import {
  X, Sparkles, TriangleAlert, AlertCircle,
  RefreshCw, FlaskConical, BookOpen,
} from 'lucide-react';
import './AiReportModal.css';

/**
 * AiReportModal
 *
 * Full-screen overlay that displays AI-structured medical report results
 * as a card grid. Opened by AiReportPanel after a successful analysis.
 *
 * Props:
 *   data         — structuredData object from the AI response
 *   model        — Gemini model name used
 *   onClose      — called to close the modal
 *   onReanalyse  — called when the user clicks Re-analyse
 */
export default function AiReportModal({ data, model, onClose, onReanalyse }) {

  // ── Lock background scroll while open ───────────────────────────────────
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  // ── Close on Escape ──────────────────────────────────────────────────────
  useEffect(() => {
    function onKey(e) { if (e.key === 'Escape') onClose(); }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // ── Helpers ──────────────────────────────────────────────────────────────

  /**
   * getStatus
   *
   * Determines whether a test result is 'high', 'low', 'normal', or null.
   *
   * Priority:
   *   1. Explicit reported_flag from the printed report (most trusted).
   *   2. Numeric comparison against the reference_range string.
   *
   * Supported range formats (all case-insensitive, optional surrounding text ignored):
   *   X - Y    e.g. "4.0 - 5.5"          → low if val < X, high if val > Y
   *   < X      e.g. "< 5.7"              → high if val >= X
   *   <= X     e.g. "<= 200"             → high if val > X
   *   > X      e.g. "> 60"              → low if val <= X
   *   >= X     e.g. ">= 40"             → low if val < X
   *
   * Returns null (no indicator) when:
   *   - reference_range or value is missing / non-numeric
   *   - the flag is unrecognised
   *   - the range format does not match any supported pattern
   */
  function getStatus(result) {
    const { reported_flag, value, reference_range } = result;

    // ── 1. Trust explicit flag from the printed report ────────────────────
    if (reported_flag) {
      const f = reported_flag.toUpperCase().trim();
      if (['H', 'HIGH', 'HH', 'CRITICAL HIGH', 'PANIC HIGH'].includes(f)) return 'high';
      if (['L', 'LOW',  'LL', 'CRITICAL LOW',  'PANIC LOW' ].includes(f)) return 'low';
      if (['A', 'ABNORMAL', '*', '!'].includes(f))                         return 'high';
      return null; // unknown flag — don't guess
    }

    // ── 2. Numeric range comparison ───────────────────────────────────────
    if (!reference_range || !value) return null;

    // Parse the test value — strip commas (Indian number format), trim spaces
    const numVal = parseFloat(String(value).replace(/,/g, '').trim());
    if (isNaN(numVal)) return null;

    // Normalise the range string: trim, collapse internal spaces
    const range = reference_range.trim().replace(/\s+/g, ' ');

    // ── Pattern A: X - Y  (bounded range, most common) ───────────────────
    // Accepts ASCII hyphen, en-dash, em-dash, minus sign
    const boundedMatch = range.match(/^([\d.]+)\s*[-–—−]\s*([\d.]+)$/);
    if (boundedMatch) {
      const lo = parseFloat(boundedMatch[1]);
      const hi = parseFloat(boundedMatch[2]);
      if (isNaN(lo) || isNaN(hi)) return null;
      if (numVal < lo) return 'low';
      if (numVal > hi) return 'high';
      return 'normal';
    }

    // ── Pattern B: < X  (strict upper bound — value must be below X) ─────
    // Result is HIGH when value reaches or exceeds the limit.
    const ltMatch = range.match(/^<\s*([\d.]+)$/);
    if (ltMatch) {
      const limit = parseFloat(ltMatch[1]);
      if (isNaN(limit)) return null;
      return numVal >= limit ? 'high' : 'normal';
    }

    // ── Pattern C: <= X  (inclusive upper bound) ─────────────────────────
    const lteMatch = range.match(/^<=\s*([\d.]+)$/);
    if (lteMatch) {
      const limit = parseFloat(lteMatch[1]);
      if (isNaN(limit)) return null;
      return numVal > limit ? 'high' : 'normal';
    }

    // ── Pattern D: > X  (strict lower bound — value must be above X) ─────
    // Result is LOW when value is at or below the limit.
    const gtMatch = range.match(/^>\s*([\d.]+)$/);
    if (gtMatch) {
      const limit = parseFloat(gtMatch[1]);
      if (isNaN(limit)) return null;
      return numVal <= limit ? 'low' : 'normal';
    }

    // ── Pattern E: >= X  (inclusive lower bound) ─────────────────────────
    const gteMatch = range.match(/^>=\s*([\d.]+)$/);
    if (gteMatch) {
      const limit = parseFloat(gteMatch[1]);
      if (isNaN(limit)) return null;
      return numVal < limit ? 'low' : 'normal';
    }

    // No recognised pattern — do not guess
    return null;
  }

  const statusConfig = {
    high:   { label: 'High',   cls: 'arm-card--high',   dot: 'arm-dot--high'   },
    low:    { label: 'Low',    cls: 'arm-card--low',    dot: 'arm-dot--low'    },
    normal: { label: 'Normal', cls: 'arm-card--normal', dot: 'arm-dot--normal' },
  };

  // Separate flagged results for the abnormal section
  const flaggedResults = (data.test_results || []).filter(r => getStatus(r) === 'high' || getStatus(r) === 'low');

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div
      className="arm-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Medical Report Analysis"
      onClick={onClose}
    >
      <div className="arm-modal" onClick={e => e.stopPropagation()}>

        {/* ── Modal header ── */}
        <div className="arm-header">
          <div className="arm-header__left">
            <div className="arm-header__icon">
              <Sparkles size={18} />
            </div>
            <div>
              <h2 className="arm-header__title">Medical Report Analysis</h2>
              <div className="arm-header__meta">
                <span className="arm-report-type-badge">{data.report_type || 'Report'}</span>
                {data.patient_name && (
                  <span className="arm-meta-chip">
                    <span className="arm-meta-label">Patient</span>
                    {data.patient_name}
                  </span>
                )}
                {data.report_date && (
                  <span className="arm-meta-chip">
                    <span className="arm-meta-label">Date</span>
                    {data.report_date}
                  </span>
                )}
                {data.lab_name && (
                  <span className="arm-meta-chip">
                    <span className="arm-meta-label">Lab</span>
                    {data.lab_name}
                  </span>
                )}
                {model && (
                  <span className="arm-model-chip">{model}</span>
                )}
              </div>
            </div>
          </div>
          <div className="arm-header__actions">
            <button
              className="arm-btn arm-btn--ghost"
              onClick={onReanalyse}
              title="Re-run analysis"
            >
              <RefreshCw size={14} />
              Re-analyse
            </button>
            <button
              className="arm-close"
              onClick={onClose}
              aria-label="Close"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* ── Scrollable content ── */}
        <div className="arm-body">

          {/* Parse warnings */}
          {data.parse_warnings?.length > 0 && (
            <div className="arm-warnings">
              <TriangleAlert size={14} />
              <div>
                <strong>Parsing notes</strong>
                <ul className="arm-warning-list">
                  {data.parse_warnings.map((w, i) => <li key={i}>{w}</li>)}
                </ul>
              </div>
            </div>
          )}

          {/* ── AI Medical Report Summary (Task 7C — Groq) ── */}
          {data.summary && (
            <section className="arm-section arm-summary-section">
              <div className="arm-section__heading">
                <BookOpen size={15} />
                <h3>AI Medical Report Summary</h3>
                {data.groq_model && (
                  <span className="arm-groq-badge" title="Summary generated by Groq AI">
                    Groq
                  </span>
                )}
              </div>
              <div className="arm-summary-card">
                {/* Render each paragraph of the summary on its own line */}
                {data.summary.split('\n').map((line, i) => {
                  const trimmed = line.trim();
                  if (!trimmed) return null;
                  // Section headings (all-caps or numbered like "1. OVERVIEW")
                  if (/^(\d+\.\s+)?[A-Z][A-Z\s]+$/.test(trimmed) || /^\d+\.\s+[A-Z]/.test(trimmed)) {
                    return <p key={i} className="arm-summary-heading">{trimmed}</p>;
                  }
                  return <p key={i} className="arm-summary-text">{trimmed}</p>;
                })}
                <p className="arm-summary-disclaimer">
                  This summary is generated by AI for general information only. It is not a
                  substitute for professional medical advice. Please consult your doctor for a
                  full interpretation of your results.
                </p>
              </div>
            </section>
          )}

          {/* Summary unavailable notice — shown only when analysis ran but Groq failed */}
          {!data.summary && data.groq_error && (
            <div className="arm-summary-unavailable">
              <BookOpen size={14} />
              <span>
                Plain-language summary could not be generated ({data.groq_error}).
                Laboratory results are still available below.
              </span>
            </div>
          )}

          {/* ── Abnormal results section ── */}
          {flaggedResults.length > 0 && (
            <section className="arm-section">
              <div className="arm-section__heading">
                <AlertCircle size={15} />
                <h3>Results Requiring Attention</h3>
              </div>
              <div className="arm-cards-grid">
                {flaggedResults.map((r, i) => {
                  const st = getStatus(r);
                  const cfg = statusConfig[st];
                  return (
                    <div key={i} className={`arm-card ${cfg?.cls || ''}`}>
                      <div className="arm-card__header">
                        <span className="arm-card__name">{r.test_name}</span>
                        {cfg && (
                          <span className={`arm-status-dot ${cfg.dot}`} title={cfg.label}>
                            {cfg.label}
                          </span>
                        )}
                      </div>
                      <div className="arm-card__value-row">
                        <span className="arm-card__value">{r.value || '—'}</span>
                        {r.unit && <span className="arm-card__unit">{r.unit}</span>}
                      </div>
                      <div className="arm-card__range">
                        {r.reference_range
                          ? <>Ref: {r.reference_range}</>
                          : <span className="arm-card__range--empty">No reference range</span>
                        }
                      </div>
                      {r.needs_verification && (
                        <div className="arm-card__verify">
                          <TriangleAlert size={11} />
                          Verify against original
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* ── All test results ── */}
          <section className="arm-section">
            <div className="arm-section__heading">
              <FlaskConical size={15} />
              <h3>
                All Test Results
                <span className="arm-count">{data.test_results?.length ?? 0}</span>
              </h3>
            </div>

            {data.test_results?.length > 0 ? (
              <div className="arm-cards-grid">
                {data.test_results.map((r, i) => {
                  const st  = getStatus(r);
                  const cfg = statusConfig[st];
                  return (
                    <div key={i} className={`arm-card ${cfg?.cls || ''}`}>
                      <div className="arm-card__header">
                        <span className="arm-card__name">{r.test_name}</span>
                        {cfg && (
                          <span className={`arm-status-dot ${cfg.dot}`} title={cfg.label}>
                            {cfg.label}
                          </span>
                        )}
                      </div>
                      <div className="arm-card__value-row">
                        <span className="arm-card__value">{r.value || '—'}</span>
                        {r.unit && <span className="arm-card__unit">{r.unit}</span>}
                      </div>
                      <div className="arm-card__range">
                        {r.reference_range
                          ? <>Ref: {r.reference_range}</>
                          : <span className="arm-card__range--empty">No reference range</span>
                        }
                      </div>
                      {r.needs_verification && (
                        <div className="arm-card__verify">
                          <TriangleAlert size={11} />
                          Verify against original
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="arm-no-results">
                <FlaskConical size={32} />
                <p>No individual test results could be identified in this document.</p>
              </div>
            )}
          </section>

          {/* Overall needs-verification */}
          {data.needs_verification && (
            <div className="arm-verify-notice">
              <TriangleAlert size={14} />
              <span>
                This report contains values that could not be read clearly from the OCR output.
                Please verify against the original document.
              </span>
            </div>
          )}

          {/* Disclaimer + timestamp */}
          <div className="arm-footer">
            <div className="arm-disclaimer">
              <AlertCircle size={12} />
              <span>
                AI analysis is for reference only. Values are extracted from OCR text and may contain errors.
                Flag indicators are derived from the printed report or numeric range comparison — not medical diagnosis.
                Always consult a qualified healthcare professional.
              </span>
            </div>
            {data.processed_at && (
              <p className="arm-timestamp">
                Analysed on{' '}
                {new Date(data.processed_at).toLocaleString('en-IN', {
                  day: '2-digit', month: 'short', year: 'numeric',
                  hour: '2-digit', minute: '2-digit',
                })}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
