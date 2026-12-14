-- ============================================================================
-- 022: bases de referência consultadas quando a validação acusa um erro.
--
-- Raspadores (supabase/scripts/sync-fontes-referencia.ts e a edge function
-- sync-focus-docs) alimentam:
--   * rejeicoes_explicadas          — artigos de rejeição (WebMania): motivo,
--                                      solução e link, por código;
--   * cff_classificacao_tributaria  — tabela cClassTrib do IBS/CBS (Portal da
--                                      Conformidade Fácil, SVRS);
--   * cff_locais_operacao           — indicadores do local da operação (cIndOp);
--   * nfse_municipios_integrados    — municípios da NFS-e (Focus NFe);
--   * focus_field_mapping           — já existia; agora com as URLs certas.
--
-- O estado de cada raspagem fica em scrape_targets (kind = 'referencia') e
-- scrape_logs, como os outros raspadores. Nada aqui apaga dados existentes.
-- ============================================================================

-- 1. Novo tipo de alvo em scrape_targets ------------------------------------
ALTER TABLE public.scrape_targets DROP CONSTRAINT IF EXISTS scrape_targets_kind_check;
ALTER TABLE public.scrape_targets
  ADD CONSTRAINT scrape_targets_kind_check CHECK (kind IN ('page', 'nt_pdf', 'referencia'));

-- 2. Rejeições explicadas por fontes externas --------------------------------
CREATE TABLE IF NOT EXISTS public.rejeicoes_explicadas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fonte TEXT NOT NULL,                       -- 'webmania'
  url TEXT NOT NULL UNIQUE,
  codigo_rejeicao TEXT NULL,                 -- '1001' (NULL = artigo geral)
  doc_type TEXT NULL,                        -- 'nfe', 'nfce', 'cte', 'mdfe'...
  titulo TEXT NOT NULL,
  motivo TEXT NULL,
  regra TEXT NULL,
  solucao TEXT NULL,
  referencia_normativa TEXT NULL,            -- ex.: 'Nota Técnica 2025.002-RTC'
  tags_xml TEXT[] NOT NULL DEFAULT '{}',     -- tags citadas no motivo (finNFe, ICMS...)
  texto_hash TEXT NOT NULL,
  ativo BOOLEAN NOT NULL DEFAULT true,
  coletado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_rejeicoes_explicadas_codigo
  ON public.rejeicoes_explicadas (codigo_rejeicao, doc_type) WHERE ativo;

-- 3. Classificação tributária IBS/CBS (cClassTrib) ---------------------------
CREATE TABLE IF NOT EXISTS public.cff_classificacao_tributaria (
  cclasstrib TEXT PRIMARY KEY CHECK (cclasstrib ~ '^\d{6}$'),
  cst TEXT NOT NULL,
  nome_cst TEXT NULL,
  nome TEXT NOT NULL,
  nome_reduzido TEXT NULL,
  perc_red_ibs NUMERIC NULL,
  perc_red_cbs NUMERIC NULL,
  tipo_aliquota INTEGER NULL,
  inicio_vigencia DATE NULL,
  fim_vigencia DATE NULL,
  data_publicacao DATE NULL,
  url_legislacao TEXT NULL,
  doc_types TEXT[] NOT NULL DEFAULT '{}',    -- documentos em que o código vale
  dados JSONB NOT NULL DEFAULT '{}'::jsonb,  -- registro completo da fonte
  texto_hash TEXT NOT NULL,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cff_cclasstrib_cst ON public.cff_classificacao_tributaria (cst);

-- 4. Indicadores dos locais de operação (cIndOp) ------------------------------
CREATE TABLE IF NOT EXISTS public.cff_locais_operacao (
  codigo TEXT PRIMARY KEY CHECK (codigo ~ '^\d{6}$'),
  nome TEXT NOT NULL,
  dispositivo_legal TEXT NULL,
  local_operacao TEXT NULL,
  local_fornecedor TEXT NULL,
  caracteristica_fornecedor TEXT NULL,
  data_publicacao DATE NULL,
  inicio_vigencia DATE NULL,
  fim_vigencia DATE NULL,
  texto_hash TEXT NOT NULL,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Municípios integrados da NFS-e -------------------------------------------
CREATE TABLE IF NOT EXISTS public.nfse_municipios_integrados (
  codigo_ibge TEXT PRIMARY KEY CHECK (codigo_ibge ~ '^\d{7}$'),
  municipio TEXT NOT NULL,
  uf CHAR(2) NOT NULL,
  ambiente_nacional TEXT NULL,               -- 'aderente' ou vazio
  url_guia TEXT NULL,
  ativo BOOLEAN NOT NULL DEFAULT true,       -- false = saiu da lista
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_nfse_municipios_uf ON public.nfse_municipios_integrados (uf);

-- 6. RLS: leitura pública (conteúdo público, sem dado pessoal); escrita só
--    pelo service role dos raspadores ou por admin.
ALTER TABLE public.rejeicoes_explicadas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cff_classificacao_tributaria ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cff_locais_operacao ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nfse_municipios_integrados ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rejeicoes_explicadas_read ON public.rejeicoes_explicadas;
CREATE POLICY rejeicoes_explicadas_read ON public.rejeicoes_explicadas FOR SELECT USING (ativo);
DROP POLICY IF EXISTS rejeicoes_explicadas_admin ON public.rejeicoes_explicadas;
CREATE POLICY rejeicoes_explicadas_admin ON public.rejeicoes_explicadas
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS cff_classificacao_read ON public.cff_classificacao_tributaria;
CREATE POLICY cff_classificacao_read ON public.cff_classificacao_tributaria FOR SELECT USING (true);
DROP POLICY IF EXISTS cff_classificacao_admin ON public.cff_classificacao_tributaria;
CREATE POLICY cff_classificacao_admin ON public.cff_classificacao_tributaria
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS cff_locais_read ON public.cff_locais_operacao;
CREATE POLICY cff_locais_read ON public.cff_locais_operacao FOR SELECT USING (true);
DROP POLICY IF EXISTS cff_locais_admin ON public.cff_locais_operacao;
CREATE POLICY cff_locais_admin ON public.cff_locais_operacao
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS nfse_municipios_read ON public.nfse_municipios_integrados;
CREATE POLICY nfse_municipios_read ON public.nfse_municipios_integrados FOR SELECT USING (true);
DROP POLICY IF EXISTS nfse_municipios_admin ON public.nfse_municipios_integrados;
CREATE POLICY nfse_municipios_admin ON public.nfse_municipios_integrados
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

REVOKE INSERT, UPDATE, DELETE ON public.rejeicoes_explicadas, public.cff_classificacao_tributaria,
  public.cff_locais_operacao, public.nfse_municipios_integrados FROM anon;
GRANT SELECT ON public.rejeicoes_explicadas, public.cff_classificacao_tributaria,
  public.cff_locais_operacao, public.nfse_municipios_integrados TO anon, authenticated;

-- 7. Alvos de raspagem (estado e histórico em scrape_targets/scrape_logs) -----
INSERT INTO public.scrape_targets (url, esfera, fonte_tipo, kind, ativo, metadata) VALUES
  ('https://ajuda.webmania.com.br/pt-BR/collections/16303406-rejeicoes', 'Nacional', 'Rejeições (WebMania)', 'referencia', true,
     '{"fonte": "webmania", "tabela": "rejeicoes_explicadas"}'),
  ('https://dfe-portal.svrs.rs.gov.br/CFF/ClassificacaoTributaria', 'Nacional', 'Tabela cClassTrib (SVRS)', 'referencia', true,
     '{"fonte": "svrs_classificacao", "tabela": "cff_classificacao_tributaria"}'),
  ('https://dfe-portal.svrs.rs.gov.br/CFF/TabelaIndicadoresDosLocaisDeOperacao', 'Nacional', 'Locais de operação (SVRS)', 'referencia', true,
     '{"fonte": "svrs_locais", "tabela": "cff_locais_operacao"}'),
  ('https://focusnfe.com.br/guides/nfse/municipios-integrados/', 'Nacional', 'Municípios NFS-e (Focus NFe)', 'referencia', true,
     '{"fonte": "focus_municipios", "tabela": "nfse_municipios_integrados"}')
ON CONFLICT (url) DO NOTHING;
