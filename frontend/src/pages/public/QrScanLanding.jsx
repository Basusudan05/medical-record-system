import { useEffect, useState, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  QrCode, FileText, AlertCircle, Loader, Shield,
  Calendar, Download, Eye, Clock, XCircle, Droplets,
  Scan, FileOutput, File,
} from 'lucide-react';
import './QrScanLanding.css';

// ── API base — works both locally (Vite proxy) and in production (Render) ──
const API_BASE = import.meta.env.VITE_API_URL
  ? `${import.meta.env.VITE_API_URL}/api`
  : '/api';

// ── Helpers ───────────────────────────────────────────────────────────────

function formatDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
  });
}

function formatExpiry(iso) {
  if (!iso) return '';
  const diff = new Date(iso) - new Date();
  if (diff <= 0) return 'Expired';
  const hours = Math.floor(diff / (1000 * 60 * 60));
  if (hours < 1) return 'Expires in < 1 hour';
  if (hours < 24) return `Expires in ${hours}h`;
  const days = Math.floor(hours / 24);
  return `Expires in ${days} day${days !== 1 ? 's' : ''}`;
}

function formatSize(bytes, kb) {
  const b = bytes || (kb ? kb * 1024 : 0);
  if (!b) return '';
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  return `${(b / (1024 * 1024)).toFixed(1)} MB`;
}

const DOC_TYPE_LABEL = {
  prescription: 'Prescription',
  blood_report: 'Blood Report',
  xray:         'X-Ray / Imaging',
  discharge:    'Discharge Summary',
  other:        'Document',
};

const DOC_TYPE_COLOR = {
  prescription: '#7c3aed',
  blood_report: '#dc2626',
  xray:         '#2563eb',
  discharge:    '#d97706',
  other:        '#6b7280',
};

// ── Main component ────────────────────────────────────────────────────────

export default function QrScanLanding() {
  const { token } = useParams();

  // page state: loading | success | error_notfound | error_expired | error_revoked | error_generic
  const [pageState, setPageState] = useState('loading');
  const [result,    setResult]    = useState(null);   // { patientName, expiresAt, records[] }
  const [errorMsg,  setErrorMsg]  = useState('');

  // Per-record loading states
  const [viewLoading,     setViewLoading]     = useState({});  // { [recordId]: bool }
  const [downloadLoading, setDownloadLoading] = useState({});  // { [recordId]: bool }
  const [fileErrors,      setFileErrors]      = useState({});  // { [recordId]: string }

  // ── Fetch shared records on mount ──────────────────────────────
  useEffect(() => {
    if (!token) {
      setPageState('error_notfound');
      setErrorMsg('No sharing token found in this URL.');
      return;
    }

    async function load() {
      try {
        const res  = await fetch(`${API_BASE}/qr/scan/${token}`);
        const data = await res.json();

        if (res.status === 410) {
          if (data.error?.toLowerCase().includes('revoked')) {
            setPageState('error_revoked');
          } else {
            setPageState('error_expired');
          }
          setErrorMsg(data.error || 'This link is no longer valid.');
          return;
        }

        if (!res.ok || !data.success) {
          setPageState('error_notfound');
          setErrorMsg(data.error || 'QR code not recognised.');
          return;
        }

        setResult(data);
        setPageState('success');
      } catch (err) {
        setPageState('error_generic');
        setErrorMsg(
          err?.message?.toLowerCase().includes('failed to fetch')
            ? 'Could not reach the server. Check your connection.'
            : err?.message || 'An unexpected error occurred.'
        );
      }
    }

    load();
  }, [token]);

  // ── Get a signed URL for a record (view or download) ───────────
  const getFileUrl = useCallback(async (recordId, download = false) => {
    setFileErrors(prev => ({ ...prev, [recordId]: '' }));
    if (download) {
      setDownloadLoading(prev => ({ ...prev, [recordId]: true }));
    } else {
      setViewLoading(prev => ({ ...prev, [recordId]: true }));
    }

    try {
      const url  = `${API_BASE}/qr-file/${token}/${recordId}${download ? '?download=true' : ''}`;
      const res  = await fetch(url);
      const data = await res.json();

      if (!res.ok || !data.success) {
        setFileErrors(prev => ({ ...prev, [recordId]: data.error || 'Could not access file.' }));
        return;
      }

      if (download) {
        // Trigger browser download
        const a       = document.createElement('a');
        a.href        = data.signedUrl;
        a.download    = data.fileName || 'medical-record';
        a.target      = '_blank';
        a.rel         = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } else {
        // Open file in new tab
        window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      setFileErrors(prev => ({
        ...prev,
        [recordId]: err?.message || 'Network error accessing file.',
      }));
    } finally {
      if (download) {
        setDownloadLoading(prev => ({ ...prev, [recordId]: false }));
      } else {
        setViewLoading(prev => ({ ...prev, [recordId]: false }));
      }
    }
  }, [token]);

  // ── Render ────────────────────────────────────────────────────
  return (
    <div className="qsl">
      {/* ── Header ── */}
      <header className="qsl__header">
        <div className="qsl__brand">
          <QrCode size={22} />
          <span>MediVault AI</span>
        </div>
        <p className="qsl__header-sub">Secure Medical Record Sharing</p>
      </header>

      <main className="qsl__main">

        {/* ── Loading ── */}
        {pageState === 'loading' && (
          <div className="qsl__state-card qsl__state-card--center">
            <Loader size={36} className="qsl__spinner" />
            <p className="qsl__state-title">Loading shared records…</p>
          </div>
        )}

        {/* ── Error: not found ── */}
        {pageState === 'error_notfound' && (
          <div className="qsl__state-card qsl__state-card--center qsl__state-card--error">
            <AlertCircle size={40} className="qsl__state-icon qsl__state-icon--error" />
            <p className="qsl__state-title">QR Code Not Recognised</p>
            <p className="qsl__state-desc">{errorMsg}</p>
            <p className="qsl__state-hint">The QR code may be invalid or was never generated by this system.</p>
            <Link to="/" className="qsl__back-btn">Go to MediVault AI</Link>
          </div>
        )}

        {/* ── Error: expired ── */}
        {pageState === 'error_expired' && (
          <div className="qsl__state-card qsl__state-card--center qsl__state-card--warn">
            <Clock size={40} className="qsl__state-icon qsl__state-icon--warn" />
            <p className="qsl__state-title">Link Has Expired</p>
            <p className="qsl__state-desc">This sharing link has passed its expiry date and can no longer be used.</p>
            <p className="qsl__state-hint">Ask the patient to generate a new QR code and share it again.</p>
          </div>
        )}

        {/* ── Error: revoked ── */}
        {pageState === 'error_revoked' && (
          <div className="qsl__state-card qsl__state-card--center qsl__state-card--warn">
            <XCircle size={40} className="qsl__state-icon qsl__state-icon--warn" />
            <p className="qsl__state-title">Access Revoked</p>
            <p className="qsl__state-desc">The patient has revoked access for this sharing link.</p>
            <p className="qsl__state-hint">Ask the patient to generate a new QR code if access is still needed.</p>
          </div>
        )}

        {/* ── Error: generic ── */}
        {pageState === 'error_generic' && (
          <div className="qsl__state-card qsl__state-card--center qsl__state-card--error">
            <AlertCircle size={40} className="qsl__state-icon qsl__state-icon--error" />
            <p className="qsl__state-title">Something Went Wrong</p>
            <p className="qsl__state-desc">{errorMsg}</p>
            <button className="qsl__back-btn" onClick={() => window.location.reload()}>
              Try Again
            </button>
          </div>
        )}

        {/* ── Success ── */}
        {pageState === 'success' && result && (
          <div className="qsl__content">

            {/* Patient info banner */}
            <div className="qsl__patient-banner">
              <div className="qsl__patient-avatar">
                {result.patientName?.[0]?.toUpperCase() || 'P'}
              </div>
              <div className="qsl__patient-info">
                <p className="qsl__patient-name">{result.patientName}</p>
                <div className="qsl__patient-meta">
                  <span className="qsl__expiry-chip">
                    <Clock size={11} />
                    {formatExpiry(result.expiresAt)}
                  </span>
                  <span className="qsl__record-count-chip">
                    {result.records.length} record{result.records.length !== 1 ? 's' : ''} shared
                  </span>
                </div>
              </div>
            </div>

            {/* Section heading */}
            <div className="qsl__section-heading">
              <FileText size={15} />
              <h2>Shared Medical Records</h2>
            </div>

            {/* Empty state */}
            {result.records.length === 0 && (
              <div className="qsl__state-card qsl__state-card--center">
                <FileText size={32} style={{ color: '#94a3b8' }} />
                <p className="qsl__state-title" style={{ fontSize: '15px' }}>No records included in this share.</p>
              </div>
            )}

            {/* Record cards */}
            <div className="qsl__cards">
              {result.records.map(r => (
                <div key={r.id} className="qsl__record-card">
                  {/* Card header */}
                  <div className="qsl__card-header">
                    <div
                      className="qsl__card-type-badge"
                      style={{ '--badge-color': DOC_TYPE_COLOR[r.document_type] || '#6b7280' }}
                    >
                      {DOC_TYPE_LABEL[r.document_type] || 'Document'}
                    </div>
                  </div>

                  {/* Card body */}
                  <div className="qsl__card-body">
                    <p className="qsl__card-name">{r.document_name}</p>
                    <div className="qsl__card-meta">
                      {(r.created_at || r.upload_date) && (
                        <span className="qsl__card-date">
                          <Calendar size={11} />
                          {formatDate(r.created_at || r.upload_date)}
                        </span>
                      )}
                      {(r.file_size_bytes || r.file_size_kb) && (
                        <span className="qsl__card-size">
                          {formatSize(r.file_size_bytes, r.file_size_kb)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* File error */}
                  {fileErrors[r.id] && (
                    <div className="qsl__card-error">
                      <AlertCircle size={12} />
                      {fileErrors[r.id]}
                    </div>
                  )}

                  {/* Card actions */}
                  <div className="qsl__card-actions">
                    <button
                      className="qsl__card-btn qsl__card-btn--view"
                      onClick={() => getFileUrl(r.id, false)}
                      disabled={viewLoading[r.id] || downloadLoading[r.id]}
                    >
                      {viewLoading[r.id]
                        ? <Loader size={13} className="qsl__btn-spinner" />
                        : <Eye size={13} />
                      }
                      {viewLoading[r.id] ? 'Opening…' : 'View'}
                    </button>
                    <button
                      className="qsl__card-btn qsl__card-btn--download"
                      onClick={() => getFileUrl(r.id, true)}
                      disabled={viewLoading[r.id] || downloadLoading[r.id]}
                    >
                      {downloadLoading[r.id]
                        ? <Loader size={13} className="qsl__btn-spinner" />
                        : <Download size={13} />
                      }
                      {downloadLoading[r.id] ? 'Preparing…' : 'Download'}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Footer notice */}
            <div className="qsl__footer-notice">
              <Shield size={14} />
              <p>
                These records were shared voluntarily by the patient. Documents are served through
                a secure, time-limited link. Access will expire on{' '}
                <strong>{formatDate(result.expiresAt)}</strong>.
                This page does not require a login — only the sharing link grants access.
              </p>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
