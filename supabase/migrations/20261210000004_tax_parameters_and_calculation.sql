-- ============================================================================
-- CAVOK Validador Fiscal — Numeric Validation Layer
-- Tables: tax_parameters, calculation_rules
-- ============================================================================

DO $$ BEGIN
  CREATE TYPE formula_tipo AS ENUM (
    'simples',
    'por_dentro',
    'substituicao_tributaria',
    'diferimento_parcial'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 1. tax_parameters (versioned by vigencia_inicio / vigencia_fim, never auto-approved)
CREATE TABLE IF NOT EXISTS public.tax_parameters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tributo TEXT NOT NULL, -- ICMS, ICMS-ST, ISS, PIS, COFINS, IPI
  esfera esfera_tipo NOT NULL DEFAULT 'Estadual',
  uf CHAR(2) NULL,
  municipio_ibge CHAR(7) NULL,
  ncm TEXT NULL,
  cest TEXT NULL,
  codigo_servico_lc116 TEXT NULL,

  aliquota_interna NUMERIC(7, 4) NULL,
  aliquota_interestadual NUMERIC(7, 4) NULL,
  aliquota_fcp NUMERIC(7, 4) NOT NULL DEFAULT 0,
  reducao_bc NUMERIC(7, 4) NOT NULL DEFAULT 0, -- percentual de redução (0 a 100)
  mva NUMERIC(7, 4) NOT NULL DEFAULT 0,
  percentual_diferimento NUMERIC(7, 4) NOT NULL DEFAULT 0,

  vigencia_inicio DATE NOT NULL,
  vigencia_fim DATE NULL,

  source_id UUID NOT NULL REFERENCES public.legal_sources(id) ON DELETE RESTRICT,
  trecho_citado TEXT NOT NULL,
  status rule_review_status NOT NULL DEFAULT 'pending_review',

  created_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tax_parameters_lookup
  ON public.tax_parameters (status, tributo, uf, vigencia_inicio, vigencia_fim);
CREATE INDEX IF NOT EXISTS idx_tax_parameters_ncm_cest
  ON public.tax_parameters (ncm, cest, codigo_servico_lc116);

DROP TRIGGER IF EXISTS trg_tax_parameters_updated_at ON public.tax_parameters;
CREATE TRIGGER trg_tax_parameters_updated_at
  BEFORE UPDATE ON public.tax_parameters
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_no_delete_tax_parameters ON public.tax_parameters;
CREATE TRIGGER trg_no_delete_tax_parameters
  BEFORE DELETE ON public.tax_parameters
  FOR EACH ROW EXECUTE FUNCTION public.prevent_physical_delete();

-- 2. calculation_rules
CREATE TABLE IF NOT EXISTS public.calculation_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tributo TEXT NOT NULL,
  tipo_formula formula_tipo NOT NULL,
  expressao_calculo TEXT NOT NULL,
  condicao_aplicacao JSONB NOT NULL DEFAULT '{}'::jsonb,
  ativo BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.calculation_rules (tributo, tipo_formula, expressao_calculo, condicao_aplicacao)
VALUES
  ('ICMS', 'simples', 'base_reduzida * (aliquota + aliquota_fcp) / 100', '{"default": true}'::jsonb),
  ('ICMS', 'por_dentro', '(valor_operacao / (1 - (aliquota + aliquota_fcp) / 100)) * (aliquota + aliquota_fcp) / 100', '{"calculo_por_dentro": true}'::jsonb),
  ('ICMS-ST', 'substituicao_tributaria', '((base_reduzida * (1 + mva / 100)) * (aliquota_interna + aliquota_fcp) / 100) - icms_proprio', '{"st": true}'::jsonb),
  ('ICMS', 'diferimento_parcial', '(base_reduzida * (aliquota / 100)) * (1 - percentual_diferimento / 100)', '{"diferimento": true}'::jsonb)
ON CONFLICT DO NOTHING;

-- RLS
ALTER TABLE public.tax_parameters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calculation_rules ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tax_parameters_read" ON public.tax_parameters
  FOR SELECT USING (status = 'approved'::rule_review_status OR public.is_reviewer_or_admin());
CREATE POLICY "tax_parameters_write" ON public.tax_parameters
  FOR INSERT WITH CHECK (public.is_reviewer_or_admin());
CREATE POLICY "tax_parameters_update" ON public.tax_parameters
  FOR UPDATE USING (public.is_reviewer_or_admin()) WITH CHECK (public.is_reviewer_or_admin());

CREATE POLICY "calculation_rules_read" ON public.calculation_rules
  FOR SELECT USING (true);
CREATE POLICY "calculation_rules_admin_write" ON public.calculation_rules
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
