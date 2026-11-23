import FormData from 'form-data';
import { config } from '../config/env.js';

const OCR_API_URL = 'https://api.ocr.space/parse/image';

// OCR.space free-tier limits
const MAX_FILE_SIZE_BYTES = 1 * 1024 * 1024; // 1 MB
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
 * Uses globalThis.fetch (Node 18+ built-in) instead of node-fetch so that
 * the --use-system-ca flag applies and Avast's CA is trusted correctly.
 *
 * @param {object} options
 * @param {Buffer}  options.fileBuffer
 * @param {string}  options.mimeType
 * @param {string}  options.fileName
 * @param {number}  options.engine — 3 (handwriting, default) or 2 (printed)
 */
export async function runOcr({ fileBuffer, mimeType, fileName, engine = 3 }) {
  if (!config.ocrSpaceApiKey) {
    return { success: false, error: 'OCR service is not configured. Contact the administrator.' };
  }

  const validationError = validateFileForOcr(fileBuffer, mimeType);
  if (validationError) {
    return { success: false, error: validationError };
  }

  // Build multipart/form-data using the form-data package
  const form = new FormData();
  form.append('file', fileBuffer, {
    filename:    fileName,
    contentType: mimeType,
  });
  form.append('language',          'eng');
  form.append('OCREngine',         String(engine));
  form.append('isOverlayRequired', 'false');
  form.append('detectOrientation', 'true');
  form.append('scale',             'true');

  // form-data headers include the correct multipart boundary
  const formHeaders = form.getHeaders();

  try {
    const controller = new AbortController();
    const timeoutId  = setTimeout(() => controller.abort(), 30_000);

    const response = await globalThis.fetch(OCR_API_URL, {
      method:  'POST',
      headers: {
        apikey: config.ocrSpaceApiKey,
        ...formHeaders,
      },
      body:   form,
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      return { success: false, error: `OCR API returned HTTP ${response.status}.` };
    }

    const data = await response.json();

    // OCR.space error codes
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
    return { success: false, error: 'Could not reach the OCR service. Check your network connection.' };
  }
}
