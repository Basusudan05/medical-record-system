import { useState, useEffect, useCallback } from 'react';
import { QrCode, Shield, Clock, X, Download, RefreshCw, AlertCircle, Loader, CheckCircle2 } from 'lucide-react';
import AppLayout from '../../components/layout/AppLayout';
import DocTypeBadge from '../../components/common/DocTypeBadge';
import Toast from '../../components/common/Toast';
import LoadingSpinner from '../../components/common/LoadingSpinner';
import EmptyState from '../../components/common/EmptyState';
import { useAuth } from '../../context/AuthContext';
import { useDocuments } from '../../hooks/useDocuments';
import { supabase } from '../../lib/supabase';
import './ShareRecordsPage.css';

const API_BASE = import.meta.env.VITE_API_URL
  ? `${import.meta.env.VITE_API_URL}/api`
  : '/api';

const DURATION_OPTIONS = [
  { value: '1h',  label: '1 hour'   },
  { value: '24h', label: '24 hours' },
  { value: '3d',  label: '3 days'   },
  { value: '7d',  label: '7 days'   },
  { value: '30d', label: '30 days'  },
];

async function getAuthToken() {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.access_token ? `Bearer ${session.access_token}` : null;
}

function formatDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
  });
}

function formatExpiry(iso) {
  if (!iso) return '—';
  const diff = new Date(iso) - new Date();
  if (diff <= 0) return 'Expired';
  const hours = Math.floor(diff / (1000 * 60 * 60));
  if (hours < 24) return `${hours}h remaining`;
  const days = Math.floor(hours / 24);
  return `${days}d remaining`;
}

export default function ShareRecordsPage() {
  const { user } = useAuth();
  const { documents, loading: docsLoading, fetchDocuments } = useDocuments();

  // ── Selection + generation state ──────────────────────────────
  const [selected,     setSelected]     = useState(new Set());
  const [duration,     setDuration]     = useState('7d');
  const [generating,   setGenerating]   = useState(false);
  const [generatedQr,  setGeneratedQr]  = useState(null); // { qrDataUri, expiresAt, tokenId }

  // ── Active tokens state ────────────────────────────────────────
  const [tokens,       setTokens]       = useState([]);
  const [tokensLoading,setTokensLoading]= useState(false);
  const [revoking,     setRevoking]     = useState(null); // tokenId being revoked

  // ── Toast ──────────────────────────────────────────────────────
  const [toast, setToast] = useState(null);

  // ── Load documents ─────────────────────────────────────────────
  useEffect(() => {
    if (user?.id) fetchDocuments(user.id);
  }, [user?.id, fetchDocuments]);

  // ── Load active tokens ─────────────────────────────────────────
  const fetchTokens = useCallback(async () => {
    const token = await getAuthToken();
    if (!token) return;
    setTokensLoading(true);
    try {
      const res  = await fetch(`${API_BASE}/qr/list`, { headers: { Authorization: token } });
      const data = await res.json();
      if (data.success) setTokens(data.tokens || []);
    } catch {
      // silent — tokens list is non-critical
    } finally {
      setTokensLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user?.id) fetchTokens();
  }, [user?.id, fetchTokens]);

  // ── Toggle record selection ────────────────────────────────────
  function toggleRecord(id) {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (selected.size === documents.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(documents.map(d => d.id)));
    }
  }

  // ── Generate QR ───────────────────────────────────────────────
  async function handleGenerate() {
    if (selected.size === 0) {
      setToast({ message: 'Select at least one record to share.', type: 'error' });
      return;
    }
    const token = await getAuthToken();
    if (!token) { setToast({ message: 'Not authenticated.', type: 'error' }); return; }

    setGenerating(true);
    try {
      const res  = await fetch(`${API_BASE}/qr/generate`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', Authorization: token },
        body:    JSON.stringify({ recordIds: [...selected], duration }),
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        setToast({ message: data.error || 'Could not generate QR code.', type: 'error' });
        return;
      }

      setGeneratedQr({ qrDataUri: data.qrDataUri, expiresAt: data.expiresAt, tokenId: data.tokenId });
      setToast({ message: 'QR code generated successfully!', type: 'success' });
      fetchTokens(); // refresh list
    } catch (err) {
      const msg = err?.message || String(err);
      setToast({
        message: msg.toLowerCase().includes('failed to fetch')
          ? 'Could not reach the server. Check your connection or try again shortly.'
          : `Network error: ${msg}`,
        type: 'error',
      });
    } finally {
      setGenerating(false);
    }
  }

  // ── Download QR ───────────────────────────────────────────────
  function handleDownload() {
    if (!generatedQr?.qrDataUri) return;
    const a       = document.createElement('a');
    a.href        = generatedQr.qrDataUri;
    a.download    = `medivault-qr-${Date.now()}.png`;
    a.click();
  }

  // ── Revoke token ──────────────────────────────────────────────
  async function handleRevoke(tokenId) {
    const token = await getAuthToken();
    if (!token) return;

    setRevoking(tokenId);
    try {
      const res  = await fetch(`${API_BASE}/qr/${tokenId}/revoke`, {
        method:  'POST',
        headers: { Authorization: token },
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        setToast({ message: data.error || 'Could not revoke QR.', type: 'error' });
        return;
      }

      setToast({ message: 'QR code revoked.', type: 'success' });
      // If the displayed QR was just revoked, clear it
      if (generatedQr?.tokenId === tokenId) setGeneratedQr(null);
      fetchTokens();
    } catch (err) {
      setToast({ message: err?.message || 'Network error.', type: 'error' });
    } finally {
      setRevoking(null);
    }
  }

  const activeTokens  = tokens.filter(t => t.is_active);
  const expiredTokens = tokens.filter(t => !t.is_active);

  return (
    <AppLayout role="patient" title="Share Records">
      <div className="share">
        <div className="share__header">
          <h2 className="share__title">Share medical records</h2>
          <p className="share__subtitle">
            Select specific records and generate a time-limited QR code for a doctor to scan.
            You control exactly which records are shared and can revoke access at any time.
          </p>
        </div>

        <div className="share__layout">
          {/* ── Left column ── */}
          <div>
            {/* Step 1: Select records */}
            <section className="share__card">
              <div className="share__card-head">
                <h3 className="share__card-title">Step 1 · Select records to share</h3>
                {documents.length > 0 && (
                  <button className="share__select-all" onClick={toggleAll}>
                    {selected.size === documents.length ? 'Deselect all' : 'Select all'}
                  </button>
                )}
              </div>

              {docsLoading ? (
                <div className="share__loading"><LoadingSpinner size="sm" label="Loading…" /></div>
              ) : documents.length === 0 ? (
                <EmptyState
                  icon={QrCode}
                  title="No documents yet"
                  message="Upload a medical document first."
                />
              ) : (
                <div className="share__record-list">
                  {documents.map(rec => (
                    <label key={rec.id} className={`share__record-item${selected.has(rec.id) ? ' share__record-item--selected' : ''}`}>
                      <input
                        type="checkbox"
                        className="share__checkbox"
                        checked={selected.has(rec.id)}
                        onChange={() => toggleRecord(rec.id)}
                      />
                      <div className="share__record-info">
                        <span className="share__record-name">{rec.document_name}</span>
                        <span className="share__record-meta">
                          <DocTypeBadge type={rec.document_type} />
                          <span className="share__record-date">{formatDate(rec.created_at)}</span>
                        </span>
                      </div>
                    </label>
                  ))}
                </div>
              )}
            </section>

            {/* Step 2: Configure + generate */}
            <section className="share__card" style={{ marginTop: 'var(--space-5)' }}>
              <h3 className="share__card-title">Step 2 · Configure access</h3>
              <div className="share__config">
                <div className="share__config-field">
                  <label className="share__config-label">
                    <Clock size={13} />
                    Access expires after
                  </label>
                  <select
                    className="share__config-select"
                    value={duration}
                    onChange={e => setDuration(e.target.value)}
                  >
                    {DURATION_OPTIONS.map(o => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Selected count */}
              <p className="share__selected-count">
                {selected.size === 0
                  ? 'No records selected'
                  : `${selected.size} record${selected.size !== 1 ? 's' : ''} selected`}
              </p>

              <div className="share__generate-area">
                <button
                  className="share__generate-btn"
                  onClick={handleGenerate}
                  disabled={generating || selected.size === 0}
                >
                  {generating
                    ? <><Loader size={15} className="share__btn-spinner" /> Generating…</>
                    : <><QrCode size={15} /> Generate QR code</>
                  }
                </button>
              </div>

              {/* Generated QR display */}
              {generatedQr && (
                <div className="share__qr-result">
                  <div className="share__qr-image-wrap">
                    <img src={generatedQr.qrDataUri} alt="Medical QR Code" className="share__qr-image" />
                  </div>
                  <div className="share__qr-meta">
                    <div className="share__qr-expires">
                      <Clock size={12} />
                      Expires: {formatDate(generatedQr.expiresAt)}
                    </div>
                    <p className="share__qr-hint">
                      Show this QR code to your doctor. They scan it to view your selected records.
                    </p>
                    <div className="share__qr-actions">
                      <button className="share__qr-btn share__qr-btn--primary" onClick={handleDownload}>
                        <Download size={14} />
                        Download PNG
                      </button>
                      <button
                        className="share__qr-btn share__qr-btn--ghost"
                        onClick={() => setGeneratedQr(null)}
                      >
                        <X size={14} />
                        Close
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* ── Right column ── */}
          <div>
            {/* Active shares */}
            <section className="share__card">
              <div className="share__card-head">
                <h3 className="share__card-title">Active shares</h3>
                <button className="share__refresh-btn" onClick={fetchTokens} title="Refresh">
                  <RefreshCw size={13} />
                </button>
              </div>

              {tokensLoading ? (
                <div className="share__loading"><LoadingSpinner size="sm" label="Loading…" /></div>
              ) : activeTokens.length === 0 ? (
                <p className="share__empty-tokens">No active QR codes. Generate one to get started.</p>
              ) : (
                activeTokens.map(t => (
                  <div key={t.id} className="share__active-item">
                    <div className="share__active-left">
                      <div className="share__active-icon"><QrCode size={16} /></div>
                      <div>
                        <div className="share__active-title">
                          {t.record_ids?.length ?? 0} record{t.record_ids?.length !== 1 ? 's' : ''} shared
                        </div>
                        <div className="share__active-meta">
                          Created {formatDate(t.created_at)} · {formatExpiry(t.expires_at)}
                        </div>
                        <div className="share__active-status share__active-status--active">
                          <CheckCircle2 size={11} /> Active
                        </div>
                      </div>
                    </div>
                    <button
                      className="share__revoke-btn"
                      title="Revoke access"
                      onClick={() => handleRevoke(t.id)}
                      disabled={revoking === t.id}
                    >
                      {revoking === t.id
                        ? <Loader size={12} className="share__btn-spinner" />
                        : <X size={14} />
                      }
                    </button>
                  </div>
                ))
              )}

              {/* Expired / revoked */}
              {expiredTokens.length > 0 && (
                <>
                  <p className="share__expired-heading">Expired / Revoked</p>
                  {expiredTokens.map(t => (
                    <div key={t.id} className="share__active-item share__active-item--expired">
                      <div className="share__active-left">
                        <div className="share__active-icon share__active-icon--dim"><QrCode size={16} /></div>
                        <div>
                          <div className="share__active-title">
                            {t.record_ids?.length ?? 0} record{t.record_ids?.length !== 1 ? 's' : ''}
                          </div>
                          <div className="share__active-meta">
                            {t.is_revoked ? 'Revoked' : `Expired ${formatDate(t.expires_at)}`}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </>
              )}
            </section>

            {/* Security info */}
            <section className="share__card share__security-card">
              <div className="share__security-icon"><Shield size={18} /></div>
              <h3 className="share__security-title">How QR sharing works</h3>
              <ul className="share__security-list">
                {[
                  'You choose exactly which records are shared.',
                  'A cryptographically secure token is generated — not a database ID.',
                  'Tokens expire automatically on the date you set.',
                  'You can revoke any share at any time.',
                  'Every access is logged with a timestamp.',
                ].map(point => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      </div>

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </AppLayout>
  );
}
