-- ============================================================================
-- CAVOK Validador Fiscal — Focus NFe Docs Sync & SEFAZ Error Dilution
-- Tables: rejection_code_catalog, focus_field_mapping, validation_feedback
-- ============================================================================

-- 1. rejection_code_catalog (versioned, append-only)
CREATE TABLE IF NOT EXISTS public.rejection_code_catalog (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo_rejeicao TEXT NOT NULL,
  doc_type TEXT NOT NULL DEFAULT 'nfe',
  mensagem_oficial TEXT NOT NULL,
  grupo_campo TEXT NULL,
  explicacao TEXT NULL,
  source_id UUID NULL REFERENCES public.legal_sources(id) ON DELETE RESTRICT,
  versao INTEGER NOT NULL DEFAULT 1,
  vigente BOOLEAN NOT NULL DEFAULT true,
  versao_anterior_id UUID NULL REFERENCES public.rejection_code_catalog(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rejection_catalog_lookup
  ON public.rejection_code_catalog (codigo_rejeicao, doc_type, vigente);

-- 2. focus_field_mapping (populated from doc.focusnfe.com.br .md & campos.focusnfe.com.br)
CREATE TABLE IF NOT EXISTS public.focus_field_mapping (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_type TEXT NOT NULL,
  focus_field_path TEXT NOT NULL,
  xml_tag_equivalente TEXT NULL,
  descricao TEXT NULL,
  obrigatorio BOOLEAN NOT NULL DEFAULT false,
  condicional_regra TEXT NULL,
  rejection_codes_relacionados TEXT[] NOT NULL DEFAULT '{}',
  onde_corrigir_cavok TEXT NULL,
  documentation_source_id UUID NULL REFERENCES public.legal_sources(id) ON DELETE RESTRICT,
  precisa_revisao BOOLEAN NOT NULL DEFAULT false,
  status rule_review_status NOT NULL DEFAULT 'pending_review',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (doc_type, focus_field_path)
);

CREATE INDEX IF NOT EXISTS idx_focus_mapping_doc_codes
  ON public.focus_field_mapping USING GIN (rejection_codes_relacionados);
CREATE INDEX IF NOT EXISTS idx_focus_mapping_doc_type
  ON public.focus_field_mapping (doc_type, status);

DROP TRIGGER IF EXISTS trg_focus_field_mapping_updated_at ON public.focus_field_mapping;
CREATE TRIGGER trg_focus_field_mapping_updated_at
  BEFORE UPDATE ON public.focus_field_mapping
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. validation_feedback (audit trail of diagnostics + doc version used)
CREATE TABLE IF NOT EXISTS public.validation_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_type TEXT NOT NULL,
  codigo_rejeicao TEXT NULL,
  campo_json_focus TEXT NULL,
  valor_atual TEXT NULL,
  diagnostico TEXT NOT NULL,
  rejection_catalog_id UUID NULL REFERENCES public.rejection_code_catalog(id) ON DELETE SET NULL,
  documentation_source_id UUID NULL REFERENCES public.legal_sources(id) ON DELETE SET NULL,
  created_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- RLS
ALTER TABLE public.rejection_code_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.focus_field_mapping ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.validation_feedback ENABLE ROW LEVEL SECURITY;

CREATE POLICY "rejection_catalog_read" ON public.rejection_code_catalog FOR SELECT USING (true);
CREATE POLICY "rejection_catalog_write" ON public.rejection_code_catalog
  FOR ALL USING (public.is_reviewer_or_admin()) WITH CHECK (public.is_reviewer_or_admin());

CREATE POLICY "focus_mapping_read" ON public.focus_field_mapping
  FOR SELECT USING (status = 'approved'::rule_review_status OR public.is_reviewer_or_admin());
CREATE POLICY "focus_mapping_write" ON public.focus_field_mapping
  FOR ALL USING (public.is_reviewer_or_admin()) WITH CHECK (public.is_reviewer_or_admin());

CREATE POLICY "validation_feedback_read" ON public.validation_feedback
  FOR SELECT USING (public.is_reviewer_or_admin() OR created_by = auth.uid());
CREATE POLICY "validation_feedback_insert" ON public.validation_feedback
  FOR INSERT WITH CHECK (true);
