import { useEffect, useState } from 'react';
import { X, Download, ExternalLink, FileText, Loader, ScanText, AlertCircle, Clock } from 'lucide-react';
import { getOcrResult } from '../../utils/ocrApi';
import './DocumentPreviewModal.css';

/**
 * DocumentPreviewModal
 *
 * Props:
 *   record      — medical_records row
 *   signedUrl   — pre-generated signed URL string (or null while loading)
 *   onClose     — called to close the modal
 *   onDownload  — called when download is clicked
 */
export default function DocumentPreviewModal({ record, signedUrl, onClose, onDownload }) {
  const isImage = record?.original_file_type?.startsWith('image/');
  const isPdf   = record?.original_file_type === 'application/pdf';

  const [ocrText,      setOcrText]      = useState(null);  // null = not loaded yet
  const [ocrLoading,   setOcrLoading]   = useState(false);
  const [ocrError,     setOcrError]     = useState('');
  const [ocrExtractedAt, setOcrExtractedAt] = useState(null);

  // Fetch saved OCR text when the modal opens (only if record is completed)
  useEffect(() => {
    if (!record?.id) return;

    async function fetchOcr() {
      setOcrLoading(true);
      setOcrError('');
      const result = await getOcrResult(record.id);
      setOcrLoading(false);

      if (result.success && (result.processedText || result.extractedText)) {
        // Prefer processed text; fall back to raw if processed is unavailable
        setOcrText(result.processedText || result.extractedText);
        setOcrExtractedAt(result.extractedAt);
      } else if (!result.success) {
        setOcrError('Could not load extracted text.');
      } else {
        // success but no text
        setOcrText('');
      }
    }

    fetchOcr();
  }, [record?.id]);

  // Close on Escape
  useEffect(() => {
    function handleKey(e) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  return (
    <div className="preview-overlay" onClick={onClose} role="dialog" aria-modal="true">
      <div className="preview-modal" onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="preview-modal__header">
          <div className="preview-modal__info">
            <FileText size={16} />
            <span className="preview-modal__name">{record?.document_name}</span>
          </div>
          <div className="preview-modal__actions">
            {signedUrl && (
              <>
                <button className="preview-modal__action-btn" onClick={onDownload} title="Download">
                  <Download size={16} />
                </button>
                <a
                  href={signedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="preview-modal__action-btn"
                  title="Open in new tab"
                >
                  <ExternalLink size={16} />
                </a>
              </>
            )}
            <button className="preview-modal__close" onClick={onClose} aria-label="Close">
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Two-pane layout: image on left, OCR text on right */}
        <div className="preview-modal__content">
          {/* Left — document image / PDF */}
          <div className="preview-modal__body">
            {!signedUrl ? (
              <div className="preview-modal__loading">
                <Loader size={28} className="preview-modal__spinner" />
                <p>Loading preview…</p>
              </div>
            ) : isImage ? (
              <img
                src={signedUrl}
                alt={record?.document_name}
                className="preview-modal__image"
              />
            ) : isPdf ? (
              <iframe
                src={signedUrl}
                title={record?.document_name}
                className="preview-modal__pdf"
              />
            ) : (
              <div className="preview-modal__unsupported">
                <FileText size={40} />
                <p>Preview not available for this file type.</p>
                <a href={signedUrl} target="_blank" rel="noopener noreferrer" className="preview-modal__open-link">
                  Open file in new tab
                </a>
              </div>
            )}
          </div>

          {/* Right — OCR extracted text */}
          <div className="preview-modal__ocr">
            <div className="preview-modal__ocr-header">
              <ScanText size={14} />
              <span>Extracted Text (OCR)</span>
            </div>

            <div className="preview-modal__ocr-body">
              {ocrLoading && (
                <div className="preview-modal__ocr-loading">
                  <Loader size={18} className="preview-modal__spinner" />
                  <span>Loading extracted text…</span>
                </div>
              )}

              {!ocrLoading && ocrError && (
                <div className="preview-modal__ocr-error">
                  <AlertCircle size={14} />
                  <span>{ocrError}</span>
                </div>
              )}

              {!ocrLoading && !ocrError && ocrText === '' && (
                <div className="preview-modal__ocr-empty">
                  <ScanText size={24} />
                  <p>No extracted text available.</p>
                  <p className="preview-modal__ocr-hint">
                    Open the full document details to run OCR on this document.
                  </p>
                </div>
              )}

              {!ocrLoading && !ocrError && ocrText && (
                <>
                  {ocrExtractedAt && (
                    <div className="preview-modal__ocr-meta">
                      <Clock size={11} />
                      Extracted on{' '}
                      {new Date(ocrExtractedAt).toLocaleString('en-IN', {
                        day: '2-digit', month: 'short', year: 'numeric',
                        hour: '2-digit', minute: '2-digit',
                      })}
                    </div>
                  )}
                  <pre className="preview-modal__ocr-text">{ocrText}</pre>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
