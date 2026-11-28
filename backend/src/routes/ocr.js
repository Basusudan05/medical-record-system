import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { supabaseAdmin } from '../config/supabaseAdmin.js';
import { runOcr } from '../services/ocrService.js';
import { processOcrText, selectOcrEngine } from '../services/ocrTextProcessor.js';

const router = Router();

// All OCR routes require authentication
router.use(requireAuth);

/**
 * POST /api/ocr/process/:recordId
 *
 * Flow:
 *   1. Verify record exists and belongs to req.user.id
 *   2. Skip if already completed (unless force=true)
 *   3. Set processing_status = 'processing'
 *   4. Download file from Supabase Storage
 *   5. Send to OCR.space
 *   6. Save extracted text to extracted_data table
 *   7. Update processing_status = 'completed' | 'failed'
 */
router.post('/process/:recordId', async (req, res, next) => {
  const { recordId } = req.params;
  const forceRetry = req.body?.force === true;
  const userId     = req.user.id;

  try {
    // ── 1. Fetch record and verify ownership ───────────────────
    const { data: record, error: fetchError } = await supabaseAdmin
      .from('medical_records')
      .select('id, patient_id, file_path, original_file_type, document_name, processing_status, document_type')
      .eq('id', recordId)
      .single();

    if (fetchError || !record) {
      console.error('[OCR] record fetch error:', fetchError?.message, 'recordId:', recordId);
      return res.status(404).json({ success: false, error: 'Document not found.' });
    }

    if (record.patient_id !== userId) {
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }

    if (!record.file_path) {
      return res.status(400).json({ success: false, error: 'Document has no associated file.' });
    }

    // ── 2. Return cached result if already completed ───────────
    if (record.processing_status === 'completed' && !forceRetry) {
      const { data: existing } = await supabaseAdmin
        .from('extracted_data')
        .select('extracted_text, processed_text, created_at')
        .eq('record_id', recordId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (existing?.extracted_text) {
        return res.json({
          success:        true,
          cached:         true,
          recordId,
          extractedText:  existing.extracted_text,
          processedText:  existing.processed_text || null,
        });
      }
      // No cached text found even though status is completed — re-process
    }

    // ── 3. Mark as processing ──────────────────────────────────
    await supabaseAdmin
      .from('medical_records')
      .update({ processing_status: 'processing', updated_at: new Date().toISOString() })
      .eq('id', recordId);

    // ── 4. Download file from Supabase Storage ─────────────────
    const { data: fileData, error: downloadError } = await supabaseAdmin.storage
      .from('medical-documents')
      .download(record.file_path);

    if (downloadError || !fileData) {
      console.error('[OCR] storage download error:', downloadError?.message);
      await supabaseAdmin
        .from('medical_records')
        .update({ processing_status: 'failed', updated_at: new Date().toISOString() })
        .eq('id', recordId);
      return res.status(502).json({ success: false, error: 'Could not retrieve the document from storage.' });
    }

    const arrayBuffer = await fileData.arrayBuffer();
    const fileBuffer  = Buffer.from(arrayBuffer);
    const mimeType    = record.original_file_type || 'image/jpeg';
    const fileName    = record.file_path.split('/').pop() || 'document';

    // ── 5. Run OCR ─────────────────────────────────────────────
    // Select engine based on document type:
    //   Engine 1 — high-accuracy printed text (lab reports, x-rays, etc.)
    //   Engine 3 — handwriting + printed hybrid (prescriptions)
    const engine = selectOcrEngine(record.document_type);
    const ocrResult = await runOcr({ fileBuffer, mimeType, fileName, engine });

    if (!ocrResult.success) {
      await supabaseAdmin
        .from('medical_records')
        .update({ processing_status: 'failed', updated_at: new Date().toISOString() })
        .eq('id', recordId);
      return res.status(422).json({ success: false, error: ocrResult.error });
    }

    // ── 6. Postprocess extracted text ─────────────────────────
    const { processedText } = processOcrText(ocrResult.text, record.document_type);

    // ── 7. Save extracted text ─────────────────────────────────
    // Strategy: try UPDATE first (row may already exist), then INSERT if not.
    // This avoids depending on a UNIQUE constraint for the upsert to work.
    const now = new Date().toISOString();

    const { data: existingRow } = await supabaseAdmin
      .from('extracted_data')
      .select('id')
      .eq('record_id', recordId)
      .maybeSingle();

    let saveError = null;

    if (existingRow) {
      // Row exists — update it
      const { error } = await supabaseAdmin
        .from('extracted_data')
        .update({
          extracted_text:  ocrResult.text,
          processed_text:  processedText,
          structured_data: { source: 'ocr.space' },
          ocr_engine:      engine,
          ocr_pages:       ocrResult.pages,
          updated_at:      now,
        })
        .eq('id', existingRow.id);
      saveError = error;
    } else {
      // No row yet — insert
      const { error } = await supabaseAdmin
        .from('extracted_data')
        .insert({
          record_id:       recordId,
          extracted_text:  ocrResult.text,
          processed_text:  processedText,
          structured_data: { source: 'ocr.space' },
          ocr_engine:      engine,
          ocr_pages:       ocrResult.pages,
          created_at:      now,
          updated_at:      now,
        });
      saveError = error;
    }

    if (saveError) {
      // OCR succeeded but DB save failed — log the real error, mark failed,
      // and tell the frontend so they know the text was NOT persisted
      console.error('[OCR] extracted_data save error:', saveError.message, '| code:', saveError.code);
      await supabaseAdmin
        .from('medical_records')
        .update({ processing_status: 'failed', updated_at: now })
        .eq('id', recordId);
      return res.status(500).json({
        success: false,
        error:   `OCR succeeded but could not save results: ${saveError.message}`,
      });
    }

    // ── 8. Mark as completed ───────────────────────────────────
    await supabaseAdmin
      .from('medical_records')
      .update({ processing_status: 'completed', updated_at: now })
      .eq('id', recordId);

    return res.json({
      success:        true,
      cached:         false,
      recordId,
      extractedText:  ocrResult.text,
      processedText,
      engine,
      pages:          ocrResult.pages,
    });

  } catch (e) {
    next(e);
  }
});

/**
 * GET /api/ocr/result/:recordId
 * Returns saved OCR result. Verifies ownership.
 */
router.get('/result/:recordId', async (req, res, next) => {
  const { recordId } = req.params;
  const userId = req.user.id;

  try {
    const { data: record, error: recErr } = await supabaseAdmin
      .from('medical_records')
      .select('id, patient_id, processing_status')
      .eq('id', recordId)
      .single();

    if (recErr || !record) {
      return res.status(404).json({ success: false, error: 'Document not found.' });
    }

    if (record.patient_id !== userId) {
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }

    const { data: extraction } = await supabaseAdmin
      .from('extracted_data')
      .select('extracted_text, processed_text, structured_data, ocr_engine, ocr_pages, created_at')
      .eq('record_id', recordId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    return res.json({
      success:          true,
      recordId,
      processingStatus: record.processing_status,
      extractedText:    extraction?.extracted_text || null,
      processedText:    extraction?.processed_text || null,
      meta:             extraction?.structured_data || null,
      ocrEngine:        extraction?.ocr_engine || null,
      ocrPages:         extraction?.ocr_pages || null,
      extractedAt:      extraction?.created_at || null,
    });

  } catch (e) {
    next(e);
  }
});

export default router;
