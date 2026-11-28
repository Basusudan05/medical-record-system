/**
 * geminiService.js
 *
 * Sends processed OCR text to Gemini and returns structured medical
 * information as a validated JSON object.
 *
 * Rules enforced in the prompt:
 *   • Never invent values, ranges, names, or dates not present in the text.
 *   • Never alter any numeric value.
 *   • Use null for any field not found in the text.
 *   • reported_flag: only copy flags explicitly printed in the report
 *     (H, L, *, ABNORMAL, HIGH, LOW, CRITICAL, etc.). Do not add flags based
 *     on comparing a value against the reference range — that would be AI
 *     diagnosis, which is prohibited.
 *   • Do not diagnose diseases or recommend medication.
 *   • Do not assume reference ranges from medical knowledge.
 */

import { GoogleGenAI } from '@google/genai';
import { config } from '../config/env.js';

// ── Model preference list (free-tier, newest first) ───────────────────────
// gemini-3.8-flash is frequently overloaded (503/timeout) in Nov 2026.
// Start with gemini-3.6-flash which responds reliably, then fall back further.
const MODEL_PREFERENCE = [
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
];

// Hard timeout per model attempt (ms).
const PER_MODEL_TIMEOUT_MS = 25_000;

// ── Prompt template ───────────────────────────────────────────────────────

function buildPrompt(processedText, documentType) {
  return `You are a medical document parser. Your ONLY job is to extract structured data from the OCR text below. You must never invent, infer, or assume any information.

DOCUMENT TYPE HINT: ${documentType || 'unknown'}

OCR TEXT:
---
${processedText}
---

EXTRACTION RULES — read carefully before responding:
1. Extract ONLY information that is explicitly written in the OCR text above.
2. For test_results: include every test, measurement, or parameter you can identify.
3. value: copy the exact numeric or text value as it appears. NEVER change a number.
4. unit: copy the exact unit as printed. If no unit is visible, use null.
5. reference_range: copy the exact range as printed. If none is visible, use null.
6. reported_flag: copy ONLY flags explicitly printed next to the result (examples: H, L, *, HIGH, LOW, ABNORMAL, CRITICAL, +, A). If no flag is printed, use null. Do NOT add flags based on your own comparison of value vs range.
7. needs_verification: set to true only if the value contains "[?]", looks garbled, or is genuinely ambiguous from the OCR text. Otherwise false.
8. patient_name, report_date, lab_name: extract only if clearly stated. Otherwise null.
9. report_type: choose the best match from: CBC, Lipid Profile, Thyroid, LFT, KFT, Blood Test, Urinalysis, Radiology, Other, Unknown.
10. parse_warnings: include a brief string for any line you could not parse clearly. Empty array if none.
11. If the text contains no recognisable medical test data, return an empty test_results array and set report_type to "Unknown".

CRITICAL: Do not diagnose, do not recommend treatment, do not add flags that are not in the text.

Respond with ONLY a valid JSON object. No markdown, no code fences, no explanation — just the raw JSON.

Required JSON structure:
{
  "report_type": "string",
  "patient_name": null,
  "report_date": null,
  "lab_name": null,
  "test_results": [
    {
      "test_name": "string",
      "value": "string",
      "unit": "string or null",
      "reference_range": "string or null",
      "reported_flag": "string or null",
      "needs_verification": false
    }
  ],
  "needs_verification": false,
  "parse_warnings": []
}`;
}

// ── JSON extraction helper ─────────────────────────────────────────────────
// Gemini sometimes wraps JSON in markdown fences despite the prompt.
// Strip them before parsing.
function extractJson(raw) {
  if (!raw || typeof raw !== 'string') return null;

  // Remove ```json ... ``` or ``` ... ``` fences
  const stripped = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();

  try {
    return JSON.parse(stripped);
  } catch {
    // Try finding the first { ... } block
    const match = stripped.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch {
        return null;
      }
    }
    return null;
  }
}

// ── Schema validation helper ───────────────────────────────────────────────
// Light validation — ensure the required top-level keys are present and
// test_results is an array. Coerce rather than reject where possible.
function validateAndCoerce(obj) {
  if (!obj || typeof obj !== 'object') return null;

  return {
    report_type:       typeof obj.report_type === 'string' ? obj.report_type : 'Unknown',
    patient_name:      obj.patient_name  || null,
    report_date:       obj.report_date   || null,
    lab_name:          obj.lab_name      || null,
    test_results:      Array.isArray(obj.test_results)
      ? obj.test_results.map(r => ({
          test_name:         String(r.test_name   || '').trim(),
          value:             String(r.value        || '').trim(),
          unit:              r.unit             || null,
          reference_range:   r.reference_range  || null,
          reported_flag:     r.reported_flag    || null,
          needs_verification: Boolean(r.needs_verification),
        })).filter(r => r.test_name)
      : [],
    needs_verification: Boolean(obj.needs_verification),
    parse_warnings:    Array.isArray(obj.parse_warnings) ? obj.parse_warnings : [],
  };
}

// ── Main export ────────────────────────────────────────────────────────────

/**
 * analyzeWithGemini
 *
 * @param {string} processedText  — cleaned OCR text from Task 7A
 * @param {string} documentType   — medical_records.document_type
 * @returns {{ success: boolean, data?: object, model?: string, error?: string, rawResponse?: string }}
 */
export async function analyzeWithGemini(processedText, documentType) {
  if (!config.geminiApiKey) {
    return {
      success: false,
      error:   'Gemini API key is not configured. Add GEMINI_API_KEY to the backend .env file.',
    };
  }

  if (!processedText || processedText.trim().length < 20) {
    return {
      success: false,
      error:   'OCR text is too short to analyse. Run OCR extraction first.',
    };
  }

  const ai     = new GoogleGenAI({ apiKey: config.geminiApiKey });
  const prompt = buildPrompt(processedText.trim(), documentType);

  let lastError = '';

  for (const modelName of MODEL_PREFERENCE) {
    try {
      console.log(`[Gemini] Trying model: ${modelName}`);

      // Race the Gemini call against a hard timeout so an overloaded
      // model doesn't stall the entire request.
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`TIMEOUT:${modelName}`)), PER_MODEL_TIMEOUT_MS)
      );

      const geminiPromise = ai.models.generateContent({
        model:    modelName,
        contents: prompt,
        config: {
          temperature:     0.1,   // low — factual extraction, not creative
          maxOutputTokens: 2048,  // extraction only — no summary needed from Gemini
        },
      });

      const response = await Promise.race([geminiPromise, timeoutPromise]);

      const rawText = response.text;

      if (!rawText) {
        lastError = `Model ${modelName} returned an empty response.`;
        continue;
      }

      const parsed = extractJson(rawText);
      if (!parsed) {
        console.error(`[Gemini] JSON parse failed for model ${modelName}. Raw (first 400 chars):`, rawText.slice(0, 400));
        // Don't try next model for a parse failure — the text is the same
        return {
          success:     false,
          error:       'AI response could not be parsed as JSON. The report format may not be supported.',
          rawResponse: rawText.slice(0, 500),
        };
      }

      const data = validateAndCoerce(parsed);
      if (!data) {
        lastError = `Model ${modelName} returned JSON with unexpected structure.`;
        continue;
      }

      console.log(`[Gemini] Success with model ${modelName}. Report type: ${data.report_type}, Tests: ${data.test_results.length}`);
      return { success: true, data, model: modelName };

    } catch (err) {
      lastError = err.message || String(err);

      // Per-model timeout — move to the next model immediately
      if (lastError.startsWith('TIMEOUT:')) {
        console.warn(`[Gemini] Model ${modelName} timed out after ${PER_MODEL_TIMEOUT_MS / 1000}s, trying next.`);
        continue;
      }

      console.error(`[Gemini] Error with model ${modelName}:`, lastError.slice(0, 200));

      // 503 / UNAVAILABLE = model overloaded — try next immediately
      if (err.status === 503 || lastError.includes('503') || lastError.toUpperCase().includes('UNAVAILABLE')) {
        console.warn(`[Gemini] Model ${modelName} unavailable (503), trying next.`);
        continue;
      }

      // 404 = model retired or not available in this region — try next
      if (err.status === 404 || lastError.includes('404') || lastError.toLowerCase().includes('not found')) {
        console.warn(`[Gemini] Model ${modelName} not found, trying next.`);
        continue;
      }

      // 429 = rate limit — stop immediately, no point trying other models
      if (err.status === 429 || lastError.includes('429') || lastError.toLowerCase().includes('quota')) {
        return {
          success: false,
          error:   'Gemini API rate limit reached. Please wait a moment and try again.',
        };
      }

      // 400 = bad request (bad key, malformed content) — stop
      if (err.status === 400) {
        return {
          success: false,
          error:   `Gemini API request error: ${lastError.slice(0, 200)}`,
        };
      }

      // 403 = invalid key / no permission — stop
      if (err.status === 403) {
        return {
          success: false,
          error:   'Gemini API key is invalid or does not have permission to use this model.',
        };
      }

      // Any other error — try next model
      continue;
    }
  }

  return {
    success: false,
    error:   `All Gemini models failed. Last error: ${lastError}`,
  };
}
