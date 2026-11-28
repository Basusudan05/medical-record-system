import { useState, useEffect, useCallback } from 'react';
import {
  ScanText, RefreshCw, Copy, CheckCheck,
  AlertCircle, Clock, Loader, Eye, EyeOff,
} from 'lucide-react';
import { startOcr, getOcrResult } from '../../utils/ocrApi';
import './OcrPanel.css';

/**
 * OcrPanel
 * Reusable component that handles the full OCR lifecycle for one document.
 *
 * Props:
 *   recordId         — medical_records.id
 *   processingStatus — current status from medical_records row
 *   documentType     — 'prescription' | 'blood_report' | etc.
 *                      (used by backend to select OCR engine)
 *   onStatusChange   — callback(newStatus) so parent can refresh its state
 */
export default function OcrPanel({ recordId, processingStatus, documentType, onStatusChange }) {
  const [state,          setState]          = useState('idle'); // idle | loading | done | error
  const [rawText,        setRawText]        = useState('');
  const [processedText,  setProcessedText]  = useState('');
  const [showRaw,        setShowRaw]        = useState(false); // toggle raw vs processed
  const [error,          setError]          = useState('');
  const [copied,         setCopied]         = useState(false);
  const [extractedAt,    setExtractedAt]    = useState(null);

  // The active text to display / copy
  const displayText = showRaw ? rawText : (processedText || rawText);
  const hasProcessed = Boolean(processedText && processedText !== rawText);

  // On mount: if the record is already completed, load saved result
  const loadExisting = useCallback(async () => {
    if (!recordId) return;
    const result = await getOcrResult(recordId);
    if (result.success && result.extractedText) {
      setRawText(result.extractedText);
      setProcessedText(result.processedText || '');
      setExtractedAt(result.extractedAt);
      setState('done');
    } else if (result.processingStatus === 'processing') {
      setState('loading');
    }
  }, [recordId]);

  useEffect(() => {
    if (processingStatus === 'completed') loadExisting();
    if (processingStatus === 'processing') setState('loading');
  }, [processingStatus, loadExisting]);

  async function handleExtract(force = false) {
    setState('loading');
    setError('');
    setRawText('');
    setProcessedText('');

    const result = await startOcr(recordId, { force });

    if (!result.success) {
      setState('error');
      setError(result.error || 'OCR failed.');
      onStatusChange?.('failed');
      return;
    }

    setRawText(result.extractedText || '');
    setProcessedText(result.processedText || '');
    setState('done');
    onStatusChange?.('completed');
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(displayText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard API blocked (e.g. http context) — silent fail
    }
  }

  return (
    <div className="ocr-panel">
      {/* Header */}
      <div className="ocr-panel__header">
        <div className="ocr-panel__title">
          <ScanText size={16} />
          <span>Extracted Text (OCR)</span>
        </div>

        <div className="ocr-panel__actions">
          {state === 'done' && (
            <>
              {/* Raw / processed toggle — only shown when processed text exists */}
              {hasProcessed && (
                <button
                  className="ocr-panel__btn ocr-panel__btn--ghost"
                  onClick={() => setShowRaw(prev => !prev)}
                  title={showRaw ? 'Show formatted text' : 'Show raw OCR text'}
                >
                  {showRaw ? <Eye size={14} /> : <EyeOff size={14} />}
                  {showRaw ? 'Formatted' : 'Raw'}
                </button>
              )}
              <button
                className="ocr-panel__btn ocr-panel__btn--ghost"
                onClick={handleCopy}
                title="Copy text"
              >
                {copied ? <CheckCheck size={14} /> : <Copy size={14} />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                className="ocr-panel__btn ocr-panel__btn--ghost"
                onClick={() => handleExtract(true)}
                title="Re-run OCR"
              >
                <RefreshCw size={14} />
                Retry
              </button>
            </>
          )}
          {(state === 'idle' || state === 'error') && (
            <button
              className="ocr-panel__btn ocr-panel__btn--primary"
              onClick={() => handleExtract(false)}
            >
              <ScanText size={14} />
              Extract text
            </button>
          )}
        </div>
      </div>

      {/* Disclaimer */}
      <div className="ocr-panel__disclaimer">
        <AlertCircle size={12} />
        <span>
          Text is extracted by the OCR.space API. Always verify extracted medical content with
          the original document. Do not use extracted text as a substitute for professional advice.
        </span>
      </div>

      {/* Body */}
      <div className="ocr-panel__body">
        {state === 'idle' && (
          <div className="ocr-panel__placeholder">
            <ScanText size={28} />
            <p>Click <strong>Extract text</strong> to run OCR on this document.</p>
            <p className="ocr-panel__hint">
              Uses OCR.space API · Max 1 MB · Printed reports use Engine 1 · Prescriptions use Engine 3
            </p>
          </div>
        )}

        {state === 'loading' && (
          <div className="ocr-panel__placeholder">
            <Loader size={28} className="ocr-panel__spinner" />
            <p>Extracting text…</p>
            <p className="ocr-panel__hint">This usually takes 5–15 seconds.</p>
          </div>
        )}

        {state === 'error' && (
          <div className="ocr-panel__error-block">
            <AlertCircle size={18} />
            <div>
              <strong>Extraction failed</strong>
              <p>{error}</p>
            </div>
          </div>
        )}

        {state === 'done' && (
          <>
            <div className="ocr-panel__meta-row">
              {extractedAt && (
                <div className="ocr-panel__meta">
                  <Clock size={12} />
                  Extracted on{' '}
                  {new Date(extractedAt).toLocaleString('en-IN', {
                    day: '2-digit', month: 'short', year: 'numeric',
                    hour: '2-digit', minute: '2-digit',
                  })}
                </div>
              )}
              {hasProcessed && (
                <span className={`ocr-panel__view-label${showRaw ? ' ocr-panel__view-label--raw' : ''}`}>
                  {showRaw ? 'Raw OCR output' : 'Formatted text'}
                </span>
              )}
            </div>
            <pre className="ocr-panel__text">{displayText}</pre>
          </>
        )}
      </div>
    </div>
  );
}
