import { Router }        from 'express';
import crypto            from 'crypto';
import { supabaseAdmin } from '../config/supabaseAdmin.js';

const router = Router();

function hashToken(raw) {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

/**
 * GET /api/qr-file/:token/:recordId
 * Public — no auth. Validates sharing token, returns 5-min signed URL.
 * ?download=true → triggers browser save-as.
 */
router.get('/:token/:recordId', async (req, res, next) => {
  const { token, recordId } = req.params;
  const isDownload = req.query.download === 'true';

  try {
    if (!token || token.length < 10) {
      return res.status(400).json({ success: false, error: 'Invalid token.' });
    }

    const tokenHash = hashToken(token);

    const { data: qrToken } = await supabaseAdmin
      .from('qr_tokens')
      .select('id, patient_id, record_ids, expires_at, revoked_at')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (!qrToken) {
      return res.status(404).json({ success: false, error: 'QR code not recognised.' });
    }
    if (qrToken.revoked_at) {
      return res.status(410).json({ success: false, error: 'This QR code has been revoked.' });
    }
    if (new Date(qrToken.expires_at) <= new Date()) {
      return res.status(410).json({ success: false, error: 'This QR code has expired.' });
    }
    if (!qrToken.record_ids.includes(recordId)) {
      return res.status(403).json({ success: false, error: 'Record not in this share.' });
    }

    const { data: record } = await supabaseAdmin
      .from('medical_records')
      .select('id, document_name, file_path, original_file_type')
      .eq('id', recordId)
      .single();

    if (!record?.file_path) {
      return res.status(404).json({ success: false, error: 'File not found.' });
    }

    const { data: signed, error: signErr } = await supabaseAdmin.storage
      .from('medical-documents')
      .createSignedUrl(record.file_path, 300, {
        download: isDownload ? (record.document_name || true) : false,
      });

    if (signErr || !signed?.signedUrl) {
      console.error('[QR-file] signed URL error:', signErr?.message);
      return res.status(500).json({ success: false, error: 'Could not generate file URL.' });
    }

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

export default router;
