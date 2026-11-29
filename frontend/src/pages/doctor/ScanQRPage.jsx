import { useState, useRef, useEffect } from 'react';
import { QrCode, Upload, Camera, AlertCircle, Loader, FileText, CheckCircle2, X } from 'lucide-react';
import AppLayout from '../../components/layout/AppLayout';
import DocTypeBadge from '../../components/common/DocTypeBadge';
import './ScanQRPage.css';

const API_BASE = import.meta.env.VITE_API_URL
  ? `${import.meta.env.VITE_API_URL}/api`
  : '/api';

function formatDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
  });
}

export default function ScanQRPage() {
  // mode: 'choose' | 'manual' | 'camera' | 'scanning' | 'result' | 'error'
  const [mode,       setMode]       = useState('choose');
  const [manualCode, setManualCode] = useState('');
  const [scanning,   setScanning]   = useState(false);
  const [result,     setResult]     = useState(null);
  const [errorMsg,   setErrorMsg]   = useState('');

  // Camera references
  const videoRef    = useRef(null);
  const streamRef   = useRef(null);
  const intervalRef = useRef(null);

  // Cleanup camera on unmount
  useEffect(() => {
    return () => stopCamera();
  }, []);

  function stopCamera() {
    if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; }
    if (streamRef.current)   { streamRef.current.getTracks().forEach(t => t.stop()); streamRef.current = null; }
  }

  // ── Validate token against backend ───────────────────────────
  async function validateToken(token) {
    setScanning(true);
    stopCamera();
    setMode('scanning');
    try {
      const res  = await fetch(`${API_BASE}/qr/scan/${token.trim()}`);
      const data = await res.json();
      setScanning(false);
      if (!res.ok || !data.success) {
        setErrorMsg(data.error || 'QR code is invalid or has expired.');
        setMode('error');
        return;
      }
      setResult(data);
      setMode('result');
    } catch (err) {
      setScanning(false);
      setErrorMsg(
        err?.message?.toLowerCase().includes('failed to fetch')
          ? 'Could not reach the server. Check your connection.'
          : `Error: ${err?.message || 'Unknown error'}`
      );
      setMode('error');
    }
  }

  // ── Manual token entry ────────────────────────────────────────
  function handleManualSubmit(e) {
    e.preventDefault();
    if (!manualCode.trim()) return;
    validateToken(manualCode);
  }

  // ── Image upload — decode QR from uploaded image ──────────────
  async function handleImageUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;

    // Dynamically import jsQR (browser-side QR decoder)
    // jsQR is loaded via a script tag approach using a CDN; here we
    // use the installed npm package via the bundler.
    try {
      const { default: jsQR } = await import('jsqr');
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width  = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decoded   = jsQR(imageData.data, imageData.width, imageData.height);

      if (!decoded?.data) {
        setErrorMsg('No QR code found in the uploaded image.');
        setMode('error');
        return;
      }

      // The QR encodes a full URL like http://localhost:5173/scan/<token>
      // Extract just the token (last path segment)
      const urlParts = decoded.data.split('/');
      const token    = urlParts[urlParts.length - 1];
      validateToken(token);
    } catch (err) {
      console.error('[QR] image decode error:', err);
      setErrorMsg('Could not decode the QR image. Make sure jsqr is installed.');
      setMode('error');
    }
  }

  // ── Camera scanning ───────────────────────────────────────────
  async function startCamera() {
    setMode('camera');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      // Poll frames every 400ms and attempt QR decode
      const { default: jsQR } = await import('jsqr');
      const canvas = document.createElement('canvas');
      intervalRef.current = setInterval(() => {
        if (!videoRef.current || videoRef.current.readyState < 2) return;
        canvas.width  = videoRef.current.videoWidth;
        canvas.height = videoRef.current.videoHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(videoRef.current, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded   = jsQR(imageData.data, imageData.width, imageData.height);
        if (decoded?.data) {
          const urlParts = decoded.data.split('/');
          const token    = urlParts[urlParts.length - 1];
          validateToken(token);
        }
      }, 400);
    } catch (err) {
      setErrorMsg('Camera access denied or unavailable. Try the image upload option.');
      setMode('error');
    }
  }

  function reset() {
    stopCamera();
    setMode('choose');
    setManualCode('');
    setResult(null);
    setErrorMsg('');
    setScanning(false);
  }

  return (
    <AppLayout role="doctor" title="Scan QR Code">
      <div className="scan">
        <div className="scan__header">
          <h2 className="scan__title">Scan Patient QR Code</h2>
          <p className="scan__subtitle">
            Scan a patient's QR code to view the medical records they have shared with you.
          </p>
        </div>

        <div className="scan__content">

          {/* ── Choose mode ── */}
          {mode === 'choose' && (
            <div className="scan__modes">
              <button className="scan__mode-card" onClick={startCamera}>
                <div className="scan__mode-icon"><Camera size={28} /></div>
                <div className="scan__mode-label">Use Camera</div>
                <div className="scan__mode-desc">Scan QR code with your device camera</div>
              </button>

              <button className="scan__mode-card" onClick={() => setMode('manual')}>
                <div className="scan__mode-icon"><QrCode size={28} /></div>
                <div className="scan__mode-label">Enter Code</div>
                <div className="scan__mode-desc">Type or paste the QR token manually</div>
              </button>

              <label className="scan__mode-card" style={{ cursor: 'pointer' }}>
                <div className="scan__mode-icon"><Upload size={28} /></div>
                <div className="scan__mode-label">Upload Image</div>
                <div className="scan__mode-desc">Upload a photo of the QR code</div>
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={handleImageUpload}
                />
              </label>
            </div>
          )}

          {/* ── Camera view ── */}
          {mode === 'camera' && (
            <div className="scan__camera-wrap">
              <div className="scan__camera-frame">
                <video ref={videoRef} className="scan__video" playsInline muted />
                <div className="scan__camera-overlay">
                  <div className="scan__camera-corner scan__camera-corner--tl" />
                  <div className="scan__camera-corner scan__camera-corner--tr" />
                  <div className="scan__camera-corner scan__camera-corner--bl" />
                  <div className="scan__camera-corner scan__camera-corner--br" />
                </div>
              </div>
              <p className="scan__camera-hint">Point the camera at a MediVault QR code</p>
              <button className="scan__cancel-btn" onClick={reset}><X size={14} /> Cancel</button>
            </div>
          )}

          {/* ── Manual entry ── */}
          {mode === 'manual' && (
            <div className="scan__manual">
              <form onSubmit={handleManualSubmit} className="scan__manual-form">
                <label className="scan__manual-label">Enter QR token</label>
                <input
                  type="text"
                  className="scan__manual-input"
                  placeholder="Paste the token from the QR URL…"
                  value={manualCode}
                  onChange={e => setManualCode(e.target.value)}
                  autoFocus
                />
                <div className="scan__manual-actions">
                  <button type="submit" className="scan__submit-btn" disabled={!manualCode.trim()}>
                    <QrCode size={15} /> Validate
                  </button>
                  <button type="button" className="scan__cancel-btn" onClick={reset}>
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* ── Scanning / loading ── */}
          {mode === 'scanning' && (
            <div className="scan__status">
              <Loader size={36} className="scan__spinner" />
              <p className="scan__status-text">Validating QR code…</p>
            </div>
          )}

          {/* ── Error ── */}
          {mode === 'error' && (
            <div className="scan__error">
              <AlertCircle size={36} />
              <p className="scan__error-title">QR Code Invalid</p>
              <p className="scan__error-desc">{errorMsg}</p>
              <button className="scan__submit-btn" onClick={reset}>Try again</button>
            </div>
          )}

          {/* ── Result ── */}
          {mode === 'result' && result && (
            <div className="scan__result">
              <div className="scan__result-header">
                <div className="scan__result-avatar">
                  {result.patientName?.[0]?.toUpperCase() || 'P'}
                </div>
                <div>
                  <p className="scan__result-name">{result.patientName}</p>
                  <p className="scan__result-sub">
                    <CheckCircle2 size={12} />
                    QR code valid · Expires {formatDate(result.expiresAt)}
                  </p>
                </div>
              </div>

              <h4 className="scan__records-heading">
                Shared records ({result.records.length})
              </h4>

              <div className="scan__records-list">
                {result.records.map(r => (
                  <div key={r.id} className="scan__record-item">
                    <FileText size={15} className="scan__record-icon" />
                    <div className="scan__record-info">
                      <span className="scan__record-name">{r.document_name}</span>
                      <span className="scan__record-meta">
                        <DocTypeBadge type={r.document_type} />
                        <span className="scan__record-date">{formatDate(r.created_at)}</span>
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="scan__notice">
                <AlertCircle size={13} />
                <span>
                  Full file access requires patient authorisation. This feature will be completed
                  in Task 9.
                </span>
              </div>

              <button className="scan__cancel-btn scan__cancel-btn--wide" onClick={reset}>
                Scan another QR
              </button>
            </div>
          )}
        </div>
      </div>
    </AppLayout>
  );
}
