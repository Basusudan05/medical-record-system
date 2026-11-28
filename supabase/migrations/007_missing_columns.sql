-- ============================================================
-- MIGRATION 007 — Add any columns from 005 and 006 that may
-- not yet exist in the live Supabase project.
-- Safe to run even if some columns already exist (IF NOT EXISTS).
-- ============================================================

-- ── From migration 005 ────────────────────────────────────────

-- Unique constraint on record_id (enables reliable upserts)
-- Wrapped in DO block so it won't error if it already exists.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'extracted_data_record_id_unique'
  ) THEN
    ALTER TABLE public.extracted_data
      ADD CONSTRAINT extracted_data_record_id_unique UNIQUE (record_id);
  END IF;
END$$;

-- OCR engine number (1 = printed text, 3 = handwriting)
ALTER TABLE public.extracted_data
  ADD COLUMN IF NOT EXISTS ocr_engine INTEGER;

-- Error detail for failed OCR attempts
ALTER TABLE public.extracted_data
  ADD COLUMN IF NOT EXISTS ocr_error TEXT;

-- ── From migration 006 ────────────────────────────────────────

-- Cleaned / postprocessed OCR text (raw stays in extracted_text)
ALTER TABLE public.extracted_data
  ADD COLUMN IF NOT EXISTS processed_text TEXT;

-- Number of pages returned by OCR.space
ALTER TABLE public.extracted_data
  ADD COLUMN IF NOT EXISTS ocr_pages INTEGER;

-- ── VERIFICATION ─────────────────────────────────────────────
-- After running you should see in Table Editor → extracted_data:
--   • ocr_engine   (integer, nullable)
--   • ocr_error    (text, nullable)
--   • processed_text (text, nullable)
--   • ocr_pages    (integer, nullable)
--   • UNIQUE constraint on record_id
