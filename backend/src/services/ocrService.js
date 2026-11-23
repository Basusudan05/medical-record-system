import { config } from '../config/env.js';

const OCR_API_URL = 'https://api.ocr.space/parse/image';

const MAX_FILE_SIZE_BYTES = 1 * 1024 * 1024; // 1 MB — OCR.space free tier limit
const SUPPORTED_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
];

/**
 * validateFileForOcr
 * Returns an error string if the file fails OCR.space constraints, otherwise null.
 */
export function validateFileForOcr(fileBuffer, mimeType) {
  if (!SUPPORTED_TYPES.includes(mimeType)) {
    return `Unsupported file type "${mimeType}". OCR supports JPG, PNG, WEBP, and PDF.`;
  }
  if (fileBuffer.length > MAX_FILE_SIZE_BYTES) {
    const sizeMB = (fileBuffer.length / (1024 * 1024)).toFixed(1);
    return `File is ${sizeMB} MB. OCR.space free tier supports files up to 1 MB. Please compress the file and try again.`;
  }
  return null;
}

/**
 * runOcr
 * Sends a file buffer to OCR.space and returns structured results.
 *
 * Uses Node's built-in FormData + Blob + globalThis.fetch (Node 18+).
 * The backend is started with --use-system-ca so Windows trusted CAs
 * (including Avast Web Shield's CA) are respected for all HTTPS calls.
 */
export async function runOcr({ fileBuffer, mimeType, fileName, engine = 3 }) {
  if (!config.ocrSpaceApiKey) {
    return { success: false, error: 'OCR service is not configured. Contact the administrator.' };
  }

  const validationError = validateFileForOcr(fileBuffer, mimeType);
  if (validationError) {
    return { success: false, error: validationError };
  }

  // Use Node's native FormData and Blob — works correctly with globalThis.fetch
  // Do NOT use the npm 'form-data' package here; it is incompatible with
  // globalThis.fetch and causes HTTP 400 errors from OCR.space.
  const form = new FormData();
  form.append('file',             new Blob([fileBuffer], { type: mimeType }), fileName);
  form.append('language',         'eng');
  form.append('OCREngine',        String(engine));
  form.append('isOverlayRequired','false');
  form.append('detectOrientation','true');
  form.append('scale',            'true');

  try {
    const controller = new AbortController();
    const timeoutId  = setTimeout(() => controller.abort(), 30_000);

    // Do NOT set Content-Type — globalThis.fetch sets the multipart boundary automatically
    const response = await globalThis.fetch(OCR_API_URL, {
      method:  'POST',
      headers: { apikey: config.ocrSpaceApiKey },
      body:    form,
      signal:  controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      console.error('[OCR] HTTP error:', response.status, errText.slice(0, 200));
      return { success: false, error: `OCR API returned HTTP ${response.status}.` };
    }

    const data = await response.json();

    if (data.OCRExitCode === 99) {
      return { success: false, error: 'OCR daily limit exceeded. Please try again tomorrow.' };
    }
    if (data.IsErroredOnProcessing) {
      const msg = data.ErrorMessage?.[0] || data.ErrorDetails || 'OCR processing failed.';
      return { success: false, error: msg };
    }

    const pages = data.ParsedResults || [];
    if (pages.length === 0) {
      return { success: false, error: 'No text could be extracted from this document.' };
    }

    const extractedText = pages
      .map(p => (p.ParsedText || '').trim())
      .filter(Boolean)
      .join('\n\n--- Page break ---\n\n');

    if (!extractedText) {
      return { success: false, error: 'The document appears to contain no readable text.' };
    }

    return {
      success: true,
      text:    extractedText,
      engine,
      pages:   pages.length,
    };

  } catch (e) {
    if (e.name === 'AbortError') {
      return { success: false, error: 'OCR request timed out after 30 seconds. Please try again.' };
    }
    console.error('[OCR] fetch error:', e.message);
    return { success: false, error: 'Could not reach the OCR service. Check your network connection.' };
  }
}
