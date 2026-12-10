-- ============================================================================
-- CAVOK Validador Fiscal — Temporal Mapping, Glossary, Coverage Gaps & Feedback
-- ============================================================================

-- 1. Temporal versioning & mapping_confidence on focus_field_mapping
ALTER TABLE public.focus_field_mapping
  DROP CONSTRAINT IF EXISTS focus_field_mapping_doc_type_focus_field_path_key;

ALTER TABLE public.focus_field_mapping
  ADD COLUMN IF NOT EXISTS vigencia_inicio DATE NOT NULL DEFAULT CURRENT_DATE,
  ADD COLUMN IF NOT EXISTS vigencia_fim DATE NULL,
  ADD COLUMN IF NOT EXISTS mapping_confidence NUMERIC(4, 3) NOT NULL DEFAULT 0.500
    CHECK (mapping_confidence >= 0 AND mapping_confidence <= 1),
  ADD COLUMN IF NOT EXISTS versao_anterior_id UUID NULL
    REFERENCES public.focus_field_mapping(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_focus_mapping_temporal
  ON public.focus_field_mapping (doc_type, focus_field_path, vigencia_inicio, vigencia_fim);

-- 2. tax_concept_glossary (canonical vocabulary: CAVOK <-> Focus <-> SEFAZ XML)
CREATE TABLE IF NOT EXISTS public.tax_concept_glossary (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conceito_canonico TEXT NOT NULL,
  sinonimo_cavok TEXT NOT NULL,
  sinonimo_focus_field TEXT NOT NULL,
  sinonimo_xml_tag TEXT NULL,
  tributo TEXT NULL, -- ICMS, PIS, COFINS, IPI, ISS, IBS, CBS
  doc_type TEXT NOT NULL DEFAULT 'nfe',
  status rule_review_status NOT NULL DEFAULT 'pending_review',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_glossary_lookup
  ON public.tax_concept_glossary (doc_type, status, conceito_canonico);

INSERT INTO public.tax_concept_glossary
  (conceito_canonico, sinonimo_cavok, sinonimo_focus_field, sinonimo_xml_tag, tributo, doc_type, status)
VALUES
  ('Situação Tributária do ICMS', 'Situação Tributária', 'items[0].icms_situacao_tributaria', 'CST', 'ICMS', 'nfe', 'approved'),
  ('Código de Benefício Fiscal', 'Código de Benefício Fiscal', 'items[0].cbenef', 'cBenef', 'ICMS', 'nfe', 'approved'),
  ('CFOP', 'CFOP', 'items[0].cfop', 'CFOP', 'ICMS', 'nfe', 'approved'),
  ('NCM', 'NCM', 'items[0].codigo_ncm', 'NCM', 'IPI', 'nfe', 'approved'),
  ('Código CEST', 'Código CEST', 'items[0].cest', 'CEST', 'ICMS-ST', 'nfe', 'approved'),
  ('Código de Tributação Nacional ISSQN', 'Código de tributação nacional do ISSQN.', 'servico.codigo_tributacao_nacional_iss', 'cTribNac', 'ISS', 'nfsenacional', 'approved')
ON CONFLICT DO NOTHING;

-- 3. coverage_gaps (priority queue for missing rules/mappings)
CREATE TABLE IF NOT EXISTS public.coverage_gaps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo_rejeicao TEXT NULL,
  doc_type TEXT NOT NULL DEFAULT 'nfe',
  uf CHAR(2) NULL,
  campo_suspeito TEXT NULL,
  support_case_id TEXT NULL,
  data_ocorrencia TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_coverage_gaps_freq
  ON public.coverage_gaps (doc_type, codigo_rejeicao, uf);

-- 4. validation_feedback enhancements (raw error persistence + outcome stats)
ALTER TABLE public.validation_feedback
  ADD COLUMN IF NOT EXISTS erro_bruto_original TEXT NULL,
  ADD COLUMN IF NOT EXISTS parser_confidence NUMERIC(4, 3) NULL,
  ADD COLUMN IF NOT EXISTS outcome TEXT NULL CHECK (outcome IN ('resolved', 'unresolved', 'wrong_rule')),
  ADD COLUMN IF NOT EXISTS focus_mapping_id UUID NULL REFERENCES public.focus_field_mapping(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rule_id UUID NULL REFERENCES public.normative_rules(id) ON DELETE SET NULL;

-- RLS
ALTER TABLE public.tax_concept_glossary ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coverage_gaps ENABLE ROW LEVEL SECURITY;

CREATE POLICY "glossary_read" ON public.tax_concept_glossary
  FOR SELECT USING (status = 'approved'::rule_review_status OR public.is_reviewer_or_admin());
CREATE POLICY "glossary_write" ON public.tax_concept_glossary
  FOR ALL USING (public.is_reviewer_or_admin()) WITH CHECK (public.is_reviewer_or_admin());

CREATE POLICY "coverage_gaps_read" ON public.coverage_gaps
  FOR SELECT USING (public.is_reviewer_or_admin());
CREATE POLICY "coverage_gaps_insert" ON public.coverage_gaps
  FOR INSERT WITH CHECK (true);
