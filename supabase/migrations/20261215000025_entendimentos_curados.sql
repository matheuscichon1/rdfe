-- ============================================================================
-- 025: conhecimento curado pelo agente curador.
--
-- O curador (edge function curar-conhecimento) lê o que os raspadores
-- coletaram (legal_sources), confronta com a leitura do Copiloto Fiscal e
-- publica aqui um entendimento estruturado: regra, condições, exceções e como
-- o Copiloto deve orientar. Nada aqui apaga dados existentes.
--
--   publicado = true   o Copiloto consulta (decisão "alinhado", sem revisão)
--   publicado = false  guardado para revisão humana (ressalva, falha da IA)
-- Uma norma que substitui outra marca a anterior com ativo = false.
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.entendimentos_curados (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id UUID NULL REFERENCES public.legal_sources(id) ON DELETE SET NULL,
  titulo TEXT NOT NULL,
  tipo_registro TEXT NOT NULL CHECK (tipo_registro IN ('norma_nt', 'resolucao', 'regra_validacao', 'prova_cenario')),
  modelos TEXT[] NOT NULL DEFAULT '{}',          -- '55', '57', '67', 'nfse'
  uf CHAR(2) NULL,
  municipio_ibge TEXT NULL CHECK (municipio_ibge IS NULL OR municipio_ibge ~ '^\d{7}$'),
  padrao_nfse TEXT NULL CHECK (padrao_nfse IS NULL OR padrao_nfse IN ('nacional', 'abrasf')),
  referencia_fonte TEXT NOT NULL DEFAULT '',
  regra_e_condicoes TEXT NOT NULL,
  excecoes_e_limites TEXT NOT NULL DEFAULT '',
  orientacao_resposta_chat TEXT NOT NULL DEFAULT '',
  dados_estruturados JSONB NOT NULL DEFAULT '{}'::jsonb,
  pontos_em_aberto JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL CHECK (status IN ('alinhado', 'consolidado_com_ressalva')),
  requer_revisao_humana BOOLEAN NOT NULL DEFAULT false,
  motivo_decisao TEXT NOT NULL DEFAULT '',
  rodadas INTEGER NOT NULL DEFAULT 1,
  publicado BOOLEAN NOT NULL DEFAULT false,
  ativo BOOLEAN NOT NULL DEFAULT true,
  substitui_id UUID NULL REFERENCES public.entendimentos_curados(id) ON DELETE SET NULL,
  texto_tsv TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('portuguese', coalesce(titulo, '') || ' ' || coalesce(referencia_fonte, '') || ' ' ||
      coalesce(regra_e_condicoes, '') || ' ' || coalesce(excecoes_e_limites, ''))
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_entendimentos_tsv ON public.entendimentos_curados USING GIN (texto_tsv);
CREATE INDEX IF NOT EXISTS idx_entendimentos_fonte ON public.entendimentos_curados (source_id);
CREATE INDEX IF NOT EXISTS idx_entendimentos_ref ON public.entendimentos_curados (referencia_fonte) WHERE ativo;

ALTER TABLE public.entendimentos_curados ENABLE ROW LEVEL SECURITY;

-- Conteúdo público (norma e orientação, sem dado pessoal): só o publicado e ativo.
DROP POLICY IF EXISTS entendimentos_read ON public.entendimentos_curados;
CREATE POLICY entendimentos_read ON public.entendimentos_curados FOR SELECT USING (ativo AND publicado);
-- Revisão humana: admin vê e edita tudo. O curador grava com a service role.
DROP POLICY IF EXISTS entendimentos_admin ON public.entendimentos_curados;
CREATE POLICY entendimentos_admin ON public.entendimentos_curados
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

REVOKE INSERT, UPDATE, DELETE ON public.entendimentos_curados FROM anon;
GRANT SELECT ON public.entendimentos_curados TO anon, authenticated;
