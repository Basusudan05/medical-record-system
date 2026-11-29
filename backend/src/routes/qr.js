import { Router }       from 'express';
import crypto           from 'crypto';
import QRCode           from 'qrcode';
import { requireAuth }  from '../middleware/auth.js';
import { supabaseAdmin } from '../config/supabaseAdmin.js';
import { config }       from '../config/env.js';

const router = Router();

// ── Helpers ───────────────────────────────────────────────────────────────

/** Generate a cryptographically random token (32 bytes = 64 hex chars) */
function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

/** SHA-256 hash of the raw token — stored in DB, never the raw value */
function hashToken(raw) {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

/** Convert duration string to a future ISO timestamp */
function expiryFromDuration(duration) {
  const ms = {
    '1h':    1 * 60 * 60 * 1000,
    '24h':  24 * 60 * 60 * 1000,
    '3d':    3 * 24 * 60 * 60 * 1000,
    '7d':    7 * 24 * 60 * 60 * 1000,
    '30d':  30 * 24 * 60 * 60 * 1000,
  }[duration];
  if (!ms) return null;
  return new Date(Date.now() + ms).toISOString();
}

/** Build the URL the QR code encodes — the scan page on the frontend */
function buildQrUrl(token) {
  const base = config.frontendUrl;
  if (!base || base.includes('localhost')) {
    // Safety guard: never encode a localhost URL into a QR code that will
    // be scanned from a phone or another device. If FRONTEND_URL is not
    // set to a real domain on Render, fail loudly so the problem is obvious.
    throw new Error(
      'FRONTEND_URL is not configured for production. ' +
      'Set FRONTEND_URL to your deployed Vercel domain on Render.'
    );
  }
  // Strip trailing slash then append the scan path
  return `${base.replace(/\/+$/, '')}/scan/${token}`;
}

router.get('/', (req, res) => {
  res.json({
    success: true,
    version: 'v3-with-file-route',
    routes:  ['POST /generate','GET /list','GET /scan/:token','GET /file/:token/:recordId','POST /:tokenId/revoke'],
  });
});

// ── POST /api/qr/generate ─────────────────────────────────────────────────
/**
 * Generate a new QR token for the authenticated patient.
 * Body: { recordIds: UUID[], duration: '24h'|'3d'|'7d'|'30d' }
 *
 * Returns the QR token (raw), a data-URI PNG of the QR code, and the token row.
 * The raw token is NEVER stored in the DB — only its SHA-256 hash is.
 */
router.post('/generate', requireAuth, async (req, res, next) => {
  const userId = req.user.id;
  const { recordIds, duration = '7d' } = req.body;

  try {
    // ── Validate duration ──────────────────────────────────────
    const expiresAt = expiryFromDuration(duration);
    if (!expiresAt) {
      return res.status(400).json({
        success: false,
        error:   'Invalid duration. Use: 24h, 3d, 7d, or 30d.',
      });
    }

    // ── Validate recordIds ─────────────────────────────────────
    if (!Array.isArray(recordIds) || recordIds.length === 0) {
      return res.status(400).json({
        success: false,
        error:   'Select at least one medical record to share.',
      });
    }

    // Verify all selected records belong to this patient
    const { data: records, error: recErr } = await supabaseAdmin
      .from('medical_records')
      .select('id')
      .eq('patient_id', userId)
      .in('id', recordIds);

    if (recErr) {
      console.error('[QR] record check error:', recErr.message);
      return res.status(500).json({ success: false, error: 'Could not verify records.' });
    }

    const foundIds = (records || []).map(r => r.id);
    const invalid  = recordIds.filter(id => !foundIds.includes(id));
    if (invalid.length > 0) {
      return res.status(403).json({
        success: false,
        error:   'One or more selected records do not belong to your account.',
      });
    }

    // ── Generate token ─────────────────────────────────────────
    const rawToken  = generateToken();
    const tokenHash = hashToken(rawToken);

    // ── Save to Supabase ───────────────────────────────────────
    const { data: saved, error: insertErr } = await supabaseAdmin
      .from('qr_tokens')
      .insert({
        patient_id:  userId,
        token_hash:  tokenHash,
        record_ids:  recordIds,
        expires_at:  expiresAt,
      })
      .select('id, patient_id, record_ids, expires_at, created_at')
      .single();

    if (insertErr) {
      console.error('[QR] insert error:', insertErr.message);
      return res.status(500).json({ success: false, error: 'Could not save QR token.' });
    }

    // ── Generate QR image ──────────────────────────────────────
    let qrUrl;
    try {
      qrUrl = buildQrUrl(rawToken);
    } catch (urlErr) {
      console.error('[QR] buildQrUrl failed:', urlErr.message);
      return res.status(500).json({ success: false, error: urlErr.message });
    }

    const qrDataUri = await QRCode.toDataURL(qrUrl, {
      width:         300,
      margin:        2,
      color:         { dark: '#0d9488', light: '#ffffff' },
      errorCorrectionLevel: 'M',
    });

    // Log the generation event
    await supabaseAdmin.from('access_logs').insert({
      patient_id:   userId,
      qr_token_id:  saved.id,
      action:       'qr_scan',           // reuse closest action type
      ip_address:   req.ip || null,
    });

    return res.json({
      success:    true,
      token:      rawToken,              // returned ONCE — patient saves/uses it
      qrDataUri,
      tokenId:    saved.id,
      expiresAt:  saved.expires_at,
      recordCount: recordIds.length,
    });

  } catch (e) {
    next(e);
  }
});

// ── GET /api/qr/list ──────────────────────────────────────────────────────
/**
 * Returns all active (non-expired, non-revoked) QR tokens for the patient.
 * Does NOT return raw tokens — only metadata.
 */
router.get('/list', requireAuth, async (req, res, next) => {
  const userId = req.user.id;

  try {
    const { data, error } = await supabaseAdmin
      .from('qr_tokens')
      .select('id, record_ids, expires_at, revoked_at, created_at')
      .eq('patient_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(500).json({ success: false, error: 'Could not load QR tokens.' });
    }

    const now    = new Date();
    const tokens = (data || []).map(t => ({
      ...t,
      is_active:  !t.revoked_at && new Date(t.expires_at) > now,
      is_expired: new Date(t.expires_at) <= now,
      is_revoked: Boolean(t.revoked_at),
    }));

    return res.json({ success: true, tokens });

  } catch (e) {
    next(e);
  }
});

// ── GET /api/qr/scan/:token ───────────────────────────────────────────────
/**
 * Public endpoint — no auth required.
 * Validates the token, returns record metadata for all shared records.
 * Does NOT return file paths or signed URLs — use /api/qr/file/:token/:recordId for that.
 */
router.get('/scan/:token', async (req, res, next) => {
  const { token } = req.params;

  try {
    if (!token || token.length < 10) {
      return res.status(400).json({ success: false, error: 'Invalid QR code.' });
    }

    const tokenHash = hashToken(token);

    const { data: qrToken, error: lookupErr } = await supabaseAdmin
      .from('qr_tokens')
      .select('id, patient_id, record_ids, expires_at, revoked_at')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (lookupErr) {
      console.error('[QR] scan lookup error:', lookupErr.message);
      return res.status(500).json({ success: false, error: 'QR validation failed.' });
    }

    if (!qrToken) {
      return res.status(404).json({ success: false, error: 'QR code not recognised.' });
    }

    if (qrToken.revoked_at) {
      return res.status(410).json({ success: false, error: 'This QR code has been revoked.' });
    }

    if (new Date(qrToken.expires_at) <= new Date()) {
      return res.status(410).json({ success: false, error: 'This QR code has expired.' });
    }

    // Fetch record metadata only — no file_path exposed
    const { data: records, error: recErr } = await supabaseAdmin
      .from('medical_records')
      .select('id, document_name, document_type, original_file_type, file_size_bytes, file_size_kb, upload_date, created_at')
      .in('id', qrToken.record_ids);

    if (recErr) {
      return res.status(500).json({ success: false, error: 'Could not load records.' });
    }

    // Fetch patient name
    const { data: patient } = await supabaseAdmin
      .from('profiles')
      .select('full_name')
      .eq('id', qrToken.patient_id)
      .single();

    // Log the scan
    await supabaseAdmin.from('access_logs').insert({
      patient_id:  qrToken.patient_id,
      qr_token_id: qrToken.id,
      action:      'qr_scan',
      ip_address:  req.ip || null,
    });

    return res.json({
      success:     true,
      patientName: patient?.full_name || 'Patient',
      expiresAt:   qrToken.expires_at,
      tokenId:     qrToken.id,
      records:     records || [],
    });

  } catch (e) {
    next(e);
  }
});

// ── GET /api/qr/file/:token/:recordId ─────────────────────────────────────
// v2 — deployed with commit a48878c, force-redeployed for Render cache bust
/**
 * Public endpoint — no auth required.
 * Validates the sharing token, then generates a short-lived signed URL
 * for one specific record. The file stays in private storage; only
 * this temporary URL is returned to the caller.
 *
 * Query param: ?download=true  → sets Content-Disposition: attachment
 */
router.get('/file/:token/:recordId', async (req, res, next) => {
  const { token, recordId } = req.params;
  const isDownload = req.query.download === 'true';

  try {
    if (!token || token.length < 10) {
      return res.status(400).json({ success: false, error: 'Invalid token.' });
    }

    const tokenHash = hashToken(token);

    // Validate the sharing token
    const { data: qrToken, error: lookupErr } = await supabaseAdmin
      .from('qr_tokens')
      .select('id, patient_id, record_ids, expires_at, revoked_at')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (lookupErr || !qrToken) {
      return res.status(404).json({ success: false, error: 'QR code not recognised.' });
    }
    if (qrToken.revoked_at) {
      return res.status(410).json({ success: false, error: 'This QR code has been revoked.' });
    }
    if (new Date(qrToken.expires_at) <= new Date()) {
      return res.status(410).json({ success: false, error: 'This QR code has expired.' });
    }

    // Verify the requested record is part of this share
    if (!qrToken.record_ids.includes(recordId)) {
      return res.status(403).json({ success: false, error: 'This record is not part of the shared set.' });
    }

    // Fetch the record to get its storage path
    const { data: record, error: recErr } = await supabaseAdmin
      .from('medical_records')
      .select('id, document_name, file_path, original_file_type')
      .eq('id', recordId)
      .single();

    if (recErr || !record) {
      return res.status(404).json({ success: false, error: 'Record not found.' });
    }

    if (!record.file_path) {
      return res.status(404).json({ success: false, error: 'No file associated with this record.' });
    }

    // Generate a 5-minute signed URL using the service-role client
    // The file stays private in storage; only this URL is shared
    const { data: signed, error: signErr } = await supabaseAdmin.storage
      .from('medical-documents')
      .createSignedUrl(record.file_path, 300, {
        download: isDownload ? (record.document_name || true) : false,
      });

    if (signErr || !signed?.signedUrl) {
      console.error('[QR] signed URL error:', signErr?.message);
      return res.status(500).json({ success: false, error: 'Could not generate file access URL.' });
    }

    // Log the access
    await supabaseAdmin.from('access_logs').insert({
      patient_id:  qrToken.patient_id,
      qr_token_id: qrToken.id,
      record_id:   recordId,
      action:      isDownload ? 'download' : 'view',
      ip_address:  req.ip || null,
    });

    return res.json({
      success:   true,
      signedUrl: signed.signedUrl,
      fileName:  record.document_name,
      mimeType:  record.original_file_type,
    });

  } catch (e) {
    next(e);
  }
});

// ── POST /api/qr/:tokenId/revoke ──────────────────────────────────────────
/**
 * Revokes a QR token. Only the owning patient can revoke.
 */
router.post('/:tokenId/revoke', requireAuth, async (req, res, next) => {
  const { tokenId } = req.params;
  const userId      = req.user.id;

  try {
    // Verify ownership
    const { data: token, error: findErr } = await supabaseAdmin
      .from('qr_tokens')
      .select('id, patient_id, revoked_at')
      .eq('id', tokenId)
      .maybeSingle();

    if (findErr || !token) {
      return res.status(404).json({ success: false, error: 'QR token not found.' });
    }
    if (token.patient_id !== userId) {
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }
    if (token.revoked_at) {
      return res.status(409).json({ success: false, error: 'Token is already revoked.' });
    }

    const now = new Date().toISOString();
    await supabaseAdmin
      .from('qr_tokens')
      .update({ revoked_at: now })
      .eq('id', tokenId);

    // Log revocation
    await supabaseAdmin.from('access_logs').insert({
      patient_id:   userId,
      qr_token_id:  tokenId,
      action:       'revoke',
      ip_address:   req.ip || null,
    });

    return res.json({ success: true, message: 'QR code revoked.' });

  } catch (e) {
    next(e);
  }
});

export default router;
