import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { QrCode, FileText, AlertCircle, Loader, Shield, Calendar } from 'lucide-react';
import DocTypeBadge from '../../components/common/DocTypeBadge';
import './QrScanLanding.css';

const API_BASE = import.meta.env.VITE_API_URL
  ? `${import.meta.env.VITE_API_URL}/api`
  : '/api';

function formatDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
  });
}

export default function QrScanLanding() {
  const { token } = useParams();
  const [state,       setState]       = useState('loading'); // loading | success | error
  const [result,      setResult]      = useState(null);
  const [errorMsg,    setErrorMsg]    = useState('');

  useEffect(() => {
    if (!token) { setState('error'); setErrorMsg('No QR token found in URL.'); return; }

    async function validate() {
      try {
        const res  = await fetch(`${API_BASE}/qr/scan/${token}`);
        const data = await res.json();

        if (!res.ok || !data.success) {
          setState('error');
          setErrorMsg(data.error || 'QR code is invalid or has expired.');
          return;
        }

        setResult(data);
        setState('success');
      } catch (err) {
        setState('error');
        setErrorMsg(
          err?.message?.toLowerCase().includes('failed to fetch')
            ? 'Could not reach the server. Please check your connection.'
            : `Error: ${err?.message || 'Unknown error'}`
        );
      }
    }

    validate();
  }, [token]);

  return (
    <div className="qsl">
      {/* Header */}
      <div className="qsl__header">
        <div className="qsl__brand">
          <QrCode size={22} />
          <span>MediVault AI</span>
        </div>
      </div>

      <div className="qsl__content">
        {/* Loading */}
        {state === 'loading' && (
          <div className="qsl__card qsl__card--center">
            <Loader size={32} className="qsl__spinner" />
            <p className="qsl__status-title">Validating QR code…</p>
          </div>
        )}

        {/* Error */}
        {state === 'error' && (
          <div className="qsl__card qsl__card--center qsl__card--error">
            <div className="qsl__error-icon"><AlertCircle size={32} /></div>
            <p className="qsl__status-title">QR Code Invalid</p>
            <p className="qsl__status-desc">{errorMsg}</p>
            <Link to="/" className="qsl__home-btn">Go to MediVault AI</Link>
          </div>
        )}

        {/* Success */}
        {state === 'success' && result && (
          <div className="qsl__card">
            {/* Patient info */}
            <div className="qsl__patient-row">
              <div className="qsl__patient-avatar">
                {result.patientName?.[0]?.toUpperCase() || 'P'}
              </div>
              <div>
                <p className="qsl__patient-name">{result.patientName}</p>
                <p className="qsl__patient-label">Medical records shared via QR</p>
              </div>
            </div>

            <div className="qsl__expiry">
              <Calendar size={12} />
              Expires on {formatDate(result.expiresAt)}
            </div>

            {/* Records list */}
            <div className="qsl__records-heading">
              Shared records ({result.records.length})
            </div>
            <div className="qsl__records-list">
              {result.records.map(r => (
                <div key={r.id} className="qsl__record-item">
                  <div className="qsl__record-icon"><FileText size={15} /></div>
                  <div className="qsl__record-info">
                    <span className="qsl__record-name">{r.document_name}</span>
                    <span className="qsl__record-meta">
                      <DocTypeBadge type={r.document_type} />
                      <span className="qsl__record-date">{formatDate(r.created_at)}</span>
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Security notice */}
            <div className="qsl__notice">
              <Shield size={13} />
              <span>
                This page shows record metadata only. File access requires authentication
                and will be managed by the treating doctor through MediVault AI.
              </span>
            </div>

            <Link to="/login" className="qsl__login-btn">
              Log in to view full records
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
