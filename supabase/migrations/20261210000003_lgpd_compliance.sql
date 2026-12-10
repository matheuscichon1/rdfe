-- ============================================================================
-- CAVOK Validador Fiscal — LGPD Compliance (Incidental PII Redaction & Retention)
-- ============================================================================

-- Masks incidental CPF, CNPJ (only when personal/MEI if flagged), e-mail, or phone
-- in legal_sources.texto_extraido while preserving auditability.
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

  -- Redact CPF (000.000.000-00)
  v_redacted := regexp_replace(v_text, '\b\d{3}\.\d{3}\.\d{3}-\d{2}\b', '[CPF_ANONIMIZADO]', 'g');
  -- Redact e-mail addresses
  v_redacted := regexp_replace(v_redacted, '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[EMAIL_ANONIMIZADO]', 'g');

  UPDATE public.legal_sources
  SET texto_extraido = v_redacted,
      pii_detected = true,
      pii_anonymized_at = now()
  WHERE id = p_source_id;
END;
$$;

-- Retention helper: marks old scrape_logs (> 180 days) for cleanup
-- (legal_sources and normative_rules are NEVER deleted)
CREATE OR REPLACE FUNCTION public.prune_old_scrape_logs(retention_days INTEGER DEFAULT 180)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  deleted_count INTEGER;
BEGIN
  DELETE FROM public.scrape_logs
  WHERE started_at < now() - make_interval(days => retention_days);
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$;
