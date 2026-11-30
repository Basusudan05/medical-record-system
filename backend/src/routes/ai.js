import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { supabaseAdmin } from '../config/supabaseAdmin.js';
import { analyzeWithGroq, GROQ_MODEL, chatWithGroq, explainPrescriptionWithGroq } from '../services/groqService.js';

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

/**
 * POST /api/ai/chat
 *
 * Task 7D — AI Medical Assistant (conversational).
 *
 * Body:
 *   message    {string}  — the user's latest question (required)
 *   history    {Array}   — [{role, content}] prior turns, newest last (optional, max 10)
 *   recordId   {string}  — UUID of a specific record to use as context (optional)
 *
 * Flow:
 *   1. Validate inputs
 *   2. If recordId provided, verify ownership and load extracted_data
 *   3. If no recordId, load a brief summary of all patient records as general context
 *   4. Build context string and call chatWithGroq
 *   5. Return { success, reply, model }
 *
 * Chat history is NOT persisted — the client maintains the conversation array
 * and sends it on each request. No existing DB table stores chat turns.
 */
router.post('/chat', async (req, res, next) => {
  const userId = req.user.id;
  const { message, history = [], recordId } = req.body;

  try {
    // ── 1. Validate ────────────────────────────────────────────
    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ success: false, error: 'message is required.' });
    }
    if (message.trim().length > 1000) {
      return res.status(400).json({ success: false, error: 'Message too long (max 1000 chars).' });
    }
    if (!Array.isArray(history)) {
      return res.status(400).json({ success: false, error: 'history must be an array.' });
    }

    // Limit history to the last 10 turns to control token usage
    const trimmedHistory = history
      .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .slice(-10)
      .map(m => ({ role: m.role, content: m.content.slice(0, 500) }));

    // Add the current message as the latest user turn
    const messages = [...trimmedHistory, { role: 'user', content: message.trim() }];

    // ── 2. Build context ───────────────────────────────────────
    let context = '';

    if (recordId) {
      // Load a specific record — verify ownership first
      const { data: record, error: recErr } = await supabaseAdmin
        .from('medical_records')
        .select('id, patient_id, document_name, document_type')
        .eq('id', recordId)
        .single();

      if (recErr || !record) {
        return res.status(404).json({ success: false, error: 'Report not found.' });
      }
      if (record.patient_id !== userId) {
        return res.status(403).json({ success: false, error: 'Access denied.' });
      }

      // Load the extracted/analysed data for this record
      const { data: ext } = await supabaseAdmin
        .from('extracted_data')
        .select('processed_text, ai_summary, structured_data')
        .eq('record_id', recordId)
        .maybeSingle();

      const aiData = ext?.structured_data?.ai;

      context = `The patient is asking about their medical report: "${record.document_name}" (${record.document_type}).`;

      if (aiData?.summary) {
        context += `\n\nAI SUMMARY OF THIS REPORT:\n${aiData.summary}`;
      }

      if (aiData?.test_results?.length > 0) {
        const rows = aiData.test_results.map(r => {
          const flag  = r.reported_flag ? ` [${r.reported_flag}]` : '';
          const range = r.reference_range ? ` (Ref: ${r.reference_range})` : '';
          return `• ${r.test_name}: ${r.value} ${r.unit || ''}${range}${flag}`;
        }).join('\n');
        context += `\n\nEXTRACTED TEST RESULTS:\n${rows}`;
      } else if (ext?.processed_text) {
        // Fall back to raw OCR text (truncated) if no structured data yet
        context += `\n\nOCR TEXT (first 1500 chars):\n${ext.processed_text.slice(0, 1500)}`;
      }

    } else {
      // No specific record — give the assistant a brief overview of all the patient's reports
      const { data: records } = await supabaseAdmin
        .from('medical_records')
        .select('id, document_name, document_type, created_at')
        .eq('patient_id', userId)
        .order('created_at', { ascending: false })
        .limit(10);

      if (records && records.length > 0) {
        const list = records.map(r =>
          `• ${r.document_name} (${r.document_type}, uploaded ${r.created_at?.slice(0, 10)})`
        ).join('\n');
        context = `The patient has the following uploaded medical reports:\n${list}\n\nIf they ask about a specific report's values, let them know they can select that report to get a more detailed answer.`;
      } else {
        context = 'The patient has not uploaded any medical reports yet. Answer general medical questions helpfully and encourage them to upload a report for specific analysis.';
      }
    }

    // ── 3. Call Groq ───────────────────────────────────────────
    const groqResult = await chatWithGroq(messages, context);

    if (!groqResult.success) {
      return res.status(502).json({ success: false, error: groqResult.error });
    }

    return res.json({
      success: true,
      reply:   groqResult.reply,
      model:   GROQ_MODEL,
    });

  } catch (e) {
    next(e);
  }
});

/**
 * POST /api/ai/explain-prescription/:recordId
 *
 * Task 7E — AI Medicine Explainer.
 *
 * Reads the processed OCR text of a prescription record owned by the
 * authenticated patient and returns plain-language medicine explanations.
 *
 * Flow:
 *   1. Verify record ownership and document_type = 'prescription'
 *   2. Load processed_text (or fall back to extracted_text) from extracted_data
 *   3. Call explainPrescriptionWithGroq
 *   4. Return structured medicine list
 *
 * Never re-runs OCR. Never modifies any stored data.
 */
router.post('/explain-prescription/:recordId', async (req, res, next) => {
  const { recordId } = req.params;
  const userId       = req.user.id;

  try {
    // ── 1. Verify record ownership ─────────────────────────────
    const { data: record, error: recErr } = await supabaseAdmin
      .from('medical_records')
      .select('id, patient_id, document_name, document_type, processing_status')
      .eq('id', recordId)
      .single();

    if (recErr || !record) {
      return res.status(404).json({ success: false, error: 'Record not found.' });
    }
    if (record.patient_id !== userId) {
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }
    if (record.document_type !== 'prescription') {
      return res.status(400).json({
        success: false,
        error:   'This feature is only available for prescription documents.',
      });
    }
    if (record.processing_status !== 'completed') {
      return res.status(400).json({
        success: false,
        error:   'OCR has not been run on this document yet. Please extract text first.',
      });
    }

    // ── 2. Load OCR text ───────────────────────────────────────
    const { data: ext, error: extErr } = await supabaseAdmin
      .from('extracted_data')
      .select('processed_text, extracted_text')
      .eq('record_id', recordId)
      .maybeSingle();

    if (extErr) {
      console.error('[AI 7E] extracted_data fetch error:', extErr.message);
      return res.status(500).json({ success: false, error: 'Could not load OCR data.' });
    }

    const prescriptionText = ext?.processed_text || ext?.extracted_text;

    if (!prescriptionText || prescriptionText.trim().length < 15) {
      return res.status(400).json({
        success: false,
        error:   'No readable text found for this prescription. Run OCR extraction first.',
      });
    }

    // ── 3. Call Groq ───────────────────────────────────────────
    const result = await explainPrescriptionWithGroq(prescriptionText);

    if (!result.success) {
      return res.status(502).json({ success: false, error: result.error });
    }

    return res.json({
      success:          true,
      recordId,
      documentName:     record.document_name,
      medicines:        result.medicines,
      unreadable_lines: result.unreadable_lines,
      parse_warnings:   result.parse_warnings,
      model:            result.model,
    });

  } catch (e) {
    next(e);
  }
});

export default router;
