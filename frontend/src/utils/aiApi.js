import { supabase } from '../lib/supabase';

const API_BASE = import.meta.env.VITE_API_URL
  ? `${import.meta.env.VITE_API_URL}/api`
  : '/api';

async function getAuthToken() {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.access_token ? `Bearer ${session.access_token}` : null;
}

/**
 * analyzeRecord — POST /api/ai/analyze/:recordId
 *
 * Sends the record's processed OCR text to Gemini for structured extraction.
 * Returns { success, structuredData, cached, model, error }
 */
export async function analyzeRecord(recordId, { force = false } = {}) {
  const token = await getAuthToken();
  if (!token) return { success: false, error: 'Not authenticated.' };

  try {
    const res = await fetch(`${API_BASE}/ai/analyze/${recordId}`, {
      method:  'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': token,
      },
      body: JSON.stringify({ force }),
    });

    const data = await res.json();
    if (!res.ok) return { success: false, error: data.error || `Server error (${res.status}).` };
    return data;

  } catch {
    return {
      success: false,
      error:   'Cannot reach the backend server. Please try again.',
    };
  }
}

/**
 * getAiResult — GET /api/ai/result/:recordId
 *
 * Returns the saved AI analysis without re-running it.
 * Returns { success, structuredData, hasAnalysis, processingStatus, error }
 */
export async function getAiResult(recordId) {
  const token = await getAuthToken();
  if (!token) return { success: false, error: 'Not authenticated.' };

  try {
    const res = await fetch(`${API_BASE}/ai/result/${recordId}`, {
      headers: { 'Authorization': token },
    });

    const data = await res.json();
    if (!res.ok) return { success: false, error: data.error || `Server error (${res.status}).` };
    return data;

  } catch {
    return { success: false, error: 'Could not fetch AI analysis.' };
  }
}

/**
 * chatWithAI — POST /api/ai/chat
 *
 * Sends a message + history + optional recordId to the AI Medical Assistant.
 * Returns { success, reply, model, error }
 */
export async function chatWithAI({ message, history = [], recordId = null }) {
  const token = await getAuthToken();
  if (!token) return { success: false, error: 'Not authenticated.' };

  try {
    const body = { message, history };
    if (recordId) body.recordId = recordId;

    const res = await fetch(`${API_BASE}/ai/chat`, {
      method:  'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': token,
      },
      body: JSON.stringify(body),
    });

    const data = await res.json();
    if (!res.ok) return { success: false, error: data.error || `Server error (${res.status}).` };
    return data;

  } catch {
    return { success: false, error: 'Cannot reach the backend server. Please try again.' };
  }
}
