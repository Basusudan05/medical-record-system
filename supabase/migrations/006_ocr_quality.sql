-- ============================================================
-- MIGRATION 006 — OCR quality improvement columns
-- Run in Supabase SQL Editor AFTER migrations 001-005.
-- ============================================================

-- ── 1. processed_text ─────────────────────────────────────────
-- Stores the postprocessed / cleaned version of the raw OCR output.
-- extracted_text is never touched — it always holds the raw string.
ALTER TABLE public.extracted_data
  ADD COLUMN IF NOT EXISTS processed_text TEXT;

-- ── 2. ocr_pages ──────────────────────────────────────────────
-- Number of pages returned by OCR.space. Previously buried inside
-- structured_data JSONB; now a proper typed column.
ALTER TABLE public.extracted_data
  ADD COLUMN IF NOT EXISTS ocr_pages INTEGER;

-- ── VERIFICATION ─────────────────────────────────────────────
-- After running you should see in Table Editor → extracted_data:
--   • New column: processed_text (text, nullable)
--   • New column: ocr_pages (integer, nullable)
-- No existing rows or policies are affected.
