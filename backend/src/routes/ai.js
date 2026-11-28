import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { supabaseAdmin } from '../config/supabaseAdmin.js';
import { analyzeWithGroq, GROQ_MODEL } from '../services/groqService.js';

const router = Router();

// All AI routes require authentication
router.use(requireAuth);

/**
 * POST /api/ai/analyze/:recordId
 *
 * Full AI analysis using Groq only.
 * Groq handles both:
 *   • Structured extraction (test names, values, units, ranges, flags)
 *   • Plain-language summary
 *
 * Flow:
 *   1. Verify record ownership
 *   2. Return cached result if present (unless force=true)
 *   3. Fetch processed_text from extracted_data
 *   4. Send to Groq — single call, returns extraction + summary
 *   5. Save to structured_data.ai and ai_summary column
 *   6. Return to frontend
 *
 * Never re-runs OCR. Never modifies extracted_text or processed_text.
 */
router.post('/analyze/:recordId', async (req, res, next) => {
  const { recordId } = req.params;
  const forceRerun   = req.body?.force === true;
  const userId       = req.user.id;

  try {
    // ── 1. Verify record ownership ─────────────────────────────
    const { data: record, error: recErr } = await supabaseAdmin
      .from('medical_records')
      .select('id, patient_id, document_type, processing_status')
      .eq('id', recordId)
      .single();

    if (recErr || !record) {
      return res.status(404).json({ success: false, error: 'Document not found.' });
    }
    if (record.patient_id !== userId) {
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }

    // ── 2. Fetch extraction row ────────────────────────────────
    const { data: extraction, error: extErr } = await supabaseAdmin
      .from('extracted_data')
      .select('id, extracted_text, processed_text, structured_data, ai_summary')
      .eq('record_id', recordId)
      .maybeSingle();

    if (extErr) {
      console.error('[AI] extracted_data fetch error:', extErr.message);
      return res.status(500).json({ success: false, error: 'Could not load OCR data.' });
    }

    if (!extraction) {
      return res.status(400).json({
        success: false,
        error:   'No OCR text found for this document. Run OCR extraction first.',
      });
    }

    // ── 3. Return cached result if available ───────────────────
    const existingAi = extraction.structured_data?.ai;
    if (existingAi && !forceRerun) {
      const cachedData = {
        ...existingAi,
        // Ensure summary is always present — merge from dedicated column if needed
        summary: existingAi.summary || extraction.ai_summary || null,
      };
      return res.json({
        success:        true,
        cached:         true,
        recordId,
        structuredData: cachedData,
        model:          existingAi.groq_model || existingAi.model || GROQ_MODEL,
      });
    }

    // ── 4. Choose text to send to Groq ─────────────────────────
    const textToAnalyze = extraction.processed_text || extraction.extracted_text;

    if (!textToAnalyze || textToAnalyze.trim().length < 20) {
      return res.status(400).json({
        success: false,
        error:   'OCR text is too short to analyse. The document may not contain readable text.',
      });
    }

    // ── 5. Call Groq ───────────────────────────────────────────
    const groqResult = await analyzeWithGroq(textToAnalyze, record.document_type);

    if (!groqResult.success) {
      return res.status(502).json({
        success: false,
        error:   groqResult.error,
        ...(groqResult.rawResponse ? { rawResponse: groqResult.rawResponse } : {}),
      });
    }

    // ── 6. Save to Supabase ────────────────────────────────────
    const now = new Date().toISOString();
    const aiPayload = {
      ...groqResult.data,
      groq_model:   GROQ_MODEL,
      model:        GROQ_MODEL,   // keep 'model' in sync for display
      processed_at: now,
    };

    const updatedStructuredData = {
      ...(extraction.structured_data || {}),
      ai: aiPayload,
    };

    const updatePayload = {
      structured_data: updatedStructuredData,
      updated_at:      now,
    };
    // Write summary to the dedicated column too
    if (groqResult.data.summary) {
      updatePayload.ai_summary = groqResult.data.summary;
    }

    const { error: saveErr } = await supabaseAdmin
      .from('extracted_data')
      .update(updatePayload)
      .eq('id', extraction.id);

    if (saveErr) {
      console.error('[AI] save error:', saveErr.message);
      // Return result even if save failed — user still sees the analysis
      return res.status(500).json({
        success:        false,
        error:          `Analysis succeeded but could not be saved: ${saveErr.message}`,
        structuredData: aiPayload,
      });
    }

    return res.json({
      success:        true,
      cached:         false,
      recordId,
      structuredData: aiPayload,
      model:          GROQ_MODEL,
    });

  } catch (e) {
    next(e);
  }
});

/**
 * GET /api/ai/result/:recordId
 *
 * Returns the saved AI analysis. Returns null if no analysis has been run.
 */
router.get('/result/:recordId', async (req, res, next) => {
  const { recordId } = req.params;
  const userId       = req.user.id;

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
      .select('structured_data, ai_summary')
      .eq('record_id', recordId)
      .maybeSingle();

    const aiData = extraction?.structured_data?.ai || null;

    // Always surface the summary — merge from dedicated column as fallback
    const structuredData = aiData
      ? { ...aiData, summary: aiData.summary || extraction?.ai_summary || null }
      : null;

    return res.json({
      success:          true,
      recordId,
      structuredData,
      hasAnalysis:      Boolean(structuredData),
      processingStatus: record.processing_status,
    });

  } catch (e) {
    next(e);
  }
});

export default router;
