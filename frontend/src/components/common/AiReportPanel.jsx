import { useState, useEffect, useCallback } from 'react';
import {
  Sparkles, RefreshCw, AlertCircle, Loader, Info, Eye, BookOpen,
} from 'lucide-react';
import { analyzeRecord, getAiResult } from '../../utils/aiApi';
import AiReportModal from './AiReportModal';
import './AiReportPanel.css';

/**
 * AiReportPanel
 *
 * Thin panel that lives on the Document Details page.
 * Handles the full AI lifecycle (idle → loading → done/error) and shows
 * a compact status summary. Full results open in AiReportModal.
 *
 * Props:
 *   recordId           — medical_records.id
 *   processingStatus   — 'pending' | 'processing' | 'completed' | 'failed'
 *   documentType       — medical_records.document_type
 *   onAnalysisComplete — optional callback() after first successful analysis
 */
export default function AiReportPanel({ recordId, processingStatus, documentType, onAnalysisComplete }) {
  // state: idle | loading | done | error | ocr_pending
  const [state,      setState]      = useState('idle');
  const [data,       setData]       = useState(null);
  const [error,      setError]      = useState('');
  const [model,      setModel]      = useState('');
  const [showModal,  setShowModal]  = useState(false);

  // On mount: load existing AI result if OCR is already completed
  const loadExisting = useCallback(async () => {
    if (!recordId) return;
    const result = await getAiResult(recordId);
    if (result.success && result.hasAnalysis) {
      setData(result.structuredData);
      setModel(result.structuredData?.model || '');
      setState('done');
    } else {
      setState('idle');
    }
  }, [recordId]);

  useEffect(() => {
    if (processingStatus === 'completed') {
      loadExisting();
    } else if (processingStatus === 'pending' || processingStatus === 'failed') {
      setState('ocr_pending');
    }
  }, [processingStatus, loadExisting]);

  async function handleAnalyze(force = false) {
    setState('loading');
    setError('');

    const result = await analyzeRecord(recordId, { force });

    if (!result.success) {
      setState('error');
      setError(result.error || 'AI analysis failed.');
      return;
    }

    setData(result.structuredData);
    setModel(result.structuredData?.model || result.model || '');
    setState('done');
    setShowModal(true);            // open modal automatically on fresh analysis
    if (!result.cached) onAnalysisComplete?.();
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <>
      <div className="ai-panel">
        {/* Header */}
        <div className="ai-panel__header">
          <div className="ai-panel__title">
            <Sparkles size={16} />
            <span>AI Analysis</span>
            {/* Show Groq badge when a Groq summary exists, otherwise no model badge */}
            {data?.groq_model && (
              <span className="ai-panel__model-badge ai-panel__model-badge--groq">
                Groq summary
              </span>
            )}
          </div>

          <div className="ai-panel__actions">
            {state === 'done' && (
              <>
                <button
                  className="ai-panel__btn ai-panel__btn--ghost"
                  onClick={() => setShowModal(true)}
                  title="View full analysis"
                >
                  <Eye size={14} />
                  View Results
                </button>
                <button
                  className="ai-panel__btn ai-panel__btn--ghost"
                  onClick={() => handleAnalyze(true)}
                  title="Re-run AI analysis"
                >
                  <RefreshCw size={14} />
                  Re-analyse
                </button>
              </>
            )}
            {state === 'idle' && (
              <button
                className="ai-panel__btn ai-panel__btn--primary"
                onClick={() => handleAnalyze(false)}
              >
                <Sparkles size={14} />
                Analyse Report
              </button>
            )}
            {state === 'error' && (
              <button
                className="ai-panel__btn ai-panel__btn--primary"
                onClick={() => handleAnalyze(false)}
              >
                <Sparkles size={14} />
                Retry
              </button>
            )}
          </div>
        </div>

        {/* Disclaimer */}
        <div className="ai-panel__disclaimer">
          <AlertCircle size={12} />
          <span>
            AI analysis is for reference only. Values are extracted from OCR text and may contain
            errors. Always verify results against the original document. This is not medical advice.
          </span>
        </div>

        {/* Body — compact status only */}
        <div className="ai-panel__body">
          {state === 'ocr_pending' && (
            <div className="ai-panel__placeholder">
              <Info size={28} />
              <p>OCR extraction required first.</p>
              <p className="ai-panel__hint">Run OCR on this document, then come back to analyse it.</p>
            </div>
          )}

          {state === 'idle' && (
            <div className="ai-panel__placeholder">
              <Sparkles size={28} />
              <p>Click <strong>Analyse Report</strong> to extract structured medical information.</p>
              <p className="ai-panel__hint">
                Uses Groq AI · Extracts test results + plain-language summary
              </p>
            </div>
          )}

          {state === 'loading' && (
            <div className="ai-panel__placeholder">
              <Loader size={28} className="ai-panel__spinner" />
              <p>Analysing with Groq AI…</p>
              <p className="ai-panel__hint">
                Extracting test results and generating summary · Usually 10–20 seconds
              </p>
            </div>
          )}

          {state === 'error' && (
            <div className="ai-panel__error-block">
              <AlertCircle size={18} />
              <div>
                <strong>Analysis failed</strong>
                <p>{error}</p>
              </div>
            </div>
          )}

          {state === 'done' && data && (
            <div className="ai-panel__summary">
              <div className="ai-panel__summary-row">
                <span className="ai-panel__report-type">{data.report_type || 'Report'}</span>
                {data.patient_name && (
                  <span className="ai-panel__meta-chip">
                    <span className="ai-panel__meta-label">Patient</span>
                    {data.patient_name}
                  </span>
                )}
                {data.report_date && (
                  <span className="ai-panel__meta-chip">
                    <span className="ai-panel__meta-label">Date</span>
                    {data.report_date}
                  </span>
                )}
              </div>
              <p className="ai-panel__summary-count">
                {data.test_results?.length ?? 0} test result{data.test_results?.length !== 1 ? 's' : ''} extracted
                {data.test_results?.some(r => r.reported_flag) && (
                  <span className="ai-panel__summary-flag-hint"> · some flagged results</span>
                )}
              </p>
              {/* Show summary availability — this is the main indicator for users */}
              {data.summary ? (
                <div className="ai-panel__summary-available">
                  <BookOpen size={13} />
                  <span>Plain-language summary available</span>
                </div>
              ) : (
                <p className="ai-panel__summary-hint-text">
                  Click <strong>View full analysis</strong> to see detailed results.
                </p>
              )}
              <button
                className="ai-panel__btn ai-panel__btn--view-full"
                onClick={() => setShowModal(true)}
              >
                <Eye size={14} />
                View full analysis
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Modal — rendered outside the panel, at root level via portal-like position */}
      {showModal && data && (
        <AiReportModal
          data={data}
          model={model}
          onClose={() => setShowModal(false)}
          onReanalyse={() => { setShowModal(false); handleAnalyze(true); }}
        />
      )}
    </>
  );
}
