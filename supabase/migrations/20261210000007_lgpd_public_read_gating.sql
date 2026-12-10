-- ============================================================================
-- CAVOK Validador Fiscal — Gate public read on PII review status
-- ----------------------------------------------------------------------------
-- Problem: "legal_sources_public_read" (migration 002) used USING (true), and
-- the storage bucket's read policy only checked bucket_id. Combined with
-- pii_detected/pii_anonymized_at (migration 003) only being set *after* an
-- admin manually runs anonymize_incidental_pii(), any incidental CPF/e-mail
-- captured by the scraper was publicly readable — both the row's
-- texto_extraido and the original PDF/HTML in storage — from the moment it
-- was collected until someone remembered to anonymize it.
--
-- Fix: track review status explicitly, default to NOT publicly readable, and
-- require it to flip to 'clean' or 'anonymized' before public/leitor access
-- (both via RLS on legal_sources and via storage.objects) is granted.
-- ============================================================================

ALTER TABLE public.legal_sources
  ADD COLUMN IF NOT EXISTS pii_review_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (pii_review_status IN ('pending', 'clean', 'anonymized'));

-- Backfill: anything already anonymized is safe to mark as such; everything
-- else starts as 'pending' (not publicly readable) until reviewed.
UPDATE public.legal_sources
SET pii_review_status = 'anonymized'
WHERE pii_anonymized_at IS NOT NULL
  AND pii_review_status = 'pending';

-- Admin-only: explicitly mark a source as reviewed and free of PII, without
-- needing to run the (destructive/rewriting) anonymization routine.
CREATE OR REPLACE FUNCTION public.mark_pii_clean(p_source_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only admin can mark a source as PII-clean';
  END IF;

  UPDATE public.legal_sources
  SET pii_review_status = 'clean'
  WHERE id = p_source_id;
END;
$$;

-- anonymize_incidental_pii must also flip the new status, or a redacted
-- source would stay stuck as 'pending' and never become publicly readable.
CREATE OR REPLACE FUNCTION public.anonymize_incidental_pii(p_source_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_text TEXT;
  v_redacted TEXT;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only admin can execute LGPD anonymization';
  END IF;

  SELECT texto_extraido INTO v_text
  FROM public.legal_sources
  WHERE id = p_source_id;

  IF v_text IS NULL THEN
    RAISE EXCEPTION 'legal_source % not found', p_source_id;
  END IF;

  v_redacted := regexp_replace(v_text, '\b\d{3}\.\d{3}\.\d{3}-\d{2}\b', '[CPF_ANONIMIZADO]', 'g');
  v_redacted := regexp_replace(v_redacted, '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[EMAIL_ANONIMIZADO]', 'g');

  UPDATE public.legal_sources
  SET texto_extraido = v_redacted,
      pii_detected = true,
      pii_anonymized_at = now(),
      pii_review_status = 'anonymized'
  WHERE id = p_source_id;
END;
$$;

-- Replace the public read policy: public/leitor can only read sources that
-- have been reviewed and found clean, or anonymized. Revisor/admin keep
-- full visibility (needed to review/anonymize in the first place).
DROP POLICY IF EXISTS "legal_sources_public_read" ON public.legal_sources;
CREATE POLICY "legal_sources_public_read" ON public.legal_sources
  FOR SELECT USING (
    pii_review_status IN ('clean', 'anonymized')
    OR public.is_reviewer_or_admin()
  );

-- Storage: the bucket held the original PDFs/HTML behind the same "public to
-- everyone" policy, bypassing the gating above entirely. Restrict read to
-- revisor/admin; public access to an original file (once its source is
-- cleared) is served through a dedicated, status-checked API route instead
-- (see api-v1 GET /v1/sources/:id/file) rather than a blanket bucket policy,
-- since storage.objects has no direct column linking it back to
-- legal_sources.pii_review_status.
DROP POLICY IF EXISTS "legal_sources_storage_public_read" ON storage.objects;
CREATE POLICY "legal_sources_storage_read" ON storage.objects
  FOR SELECT USING (bucket_id = 'legal-sources' AND public.is_reviewer_or_admin());

-- ============================================================================
-- Defense in depth: reject obviously-wrong tax percentages at the DB level
-- too (not just in tax_calculator.ts), since a reviewer could otherwise type
-- e.g. 150 instead of 15 for reducao_bc and have it accepted silently.
-- aliquota_interna/aliquota_interestadual can be NULL (not always applicable)
-- but when present must be within [0, 100], same as the other percentages.
-- mva is allowed above 100 (ICMS-ST MVA can legitimately exceed 100%).
-- ============================================================================
ALTER TABLE public.tax_parameters
  ADD CONSTRAINT tax_parameters_aliquota_interna_range
    CHECK (aliquota_interna IS NULL OR (aliquota_interna >= 0 AND aliquota_interna <= 100)),
  ADD CONSTRAINT tax_parameters_aliquota_interestadual_range
    CHECK (aliquota_interestadual IS NULL OR (aliquota_interestadual >= 0 AND aliquota_interestadual <= 100)),
  ADD CONSTRAINT tax_parameters_aliquota_fcp_range
    CHECK (aliquota_fcp >= 0 AND aliquota_fcp <= 100),
  ADD CONSTRAINT tax_parameters_reducao_bc_range
    CHECK (reducao_bc >= 0 AND reducao_bc <= 100),
  ADD CONSTRAINT tax_parameters_mva_range
    CHECK (mva >= 0),
  ADD CONSTRAINT tax_parameters_percentual_diferimento_range
    CHECK (percentual_diferimento >= 0 AND percentual_diferimento <= 100);

-- ============================================================================
-- Prevent duplicate "active" focus_field_mapping rows.
-- ----------------------------------------------------------------------------
-- Migration 006 dropped the (doc_type, focus_field_path) UNIQUE constraint to
-- allow temporal versioning (several historical rows per field, each with its
-- own vigencia_inicio/vigencia_fim), but added no replacement constraint.
-- sync-focus-docs relies entirely on application logic (checking
-- vigencia_fim IS NULL) to avoid creating a second "currently active" row for
-- the same field; a race between two concurrent sync runs could create two
-- such rows, after which GET /v1/validate's lookup (ordered only by
-- mapping_confidence, not filtered for uniqueness) has no deterministic way
-- to pick one. A partial unique index enforces "at most one active row per
-- field" at the database level regardless of application-level races.
-- ============================================================================
CREATE UNIQUE INDEX IF NOT EXISTS idx_focus_mapping_one_active_per_field
  ON public.focus_field_mapping (doc_type, focus_field_path)
  WHERE (vigencia_fim IS NULL);
