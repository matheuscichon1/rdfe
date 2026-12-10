-- ============================================================================
-- 009: fix CPF redaction in anonymize_incidental_pii.
--
-- In PostgreSQL regular expressions '\b' is a BACKSPACE, not a word boundary
-- (that is '\y'). The CPF pattern '\b\d{3}...\d{2}\b' therefore never
-- matched: anonymization redacted e-mails but left CPFs in texto_extraido
-- while still flipping pii_review_status to 'anonymized' (publicly readable).
-- Same function as in 007, with '\y' instead of '\b'.
-- ============================================================================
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

  v_redacted := regexp_replace(v_text, '\y\d{3}\.\d{3}\.\d{3}-\d{2}\y', '[CPF_ANONIMIZADO]', 'g');
  v_redacted := regexp_replace(v_redacted, '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[EMAIL_ANONIMIZADO]', 'g');

  UPDATE public.legal_sources
  SET texto_extraido = v_redacted,
      pii_detected = true,
      pii_anonymized_at = now(),
      pii_review_status = 'anonymized'
  WHERE id = p_source_id;
END;
$$;

-- Sources anonymized by the broken version may still contain CPFs: redact
-- them again (no is_admin() check needed in a migration).
UPDATE public.legal_sources
SET texto_extraido = regexp_replace(texto_extraido, '\y\d{3}\.\d{3}\.\d{3}-\d{2}\y', '[CPF_ANONIMIZADO]', 'g')
WHERE pii_review_status = 'anonymized'
  AND texto_extraido ~ '\y\d{3}\.\d{3}\.\d{3}-\d{2}\y';
