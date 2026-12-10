-- ============================================================================
-- 010: catálogo de Notas Técnicas (NF-e/NFC-e, CT-e/CT-e OS/BP-e, MDF-e).
--
-- * scrape_targets ganha `kind` ('page' = alvo genérico do scrape-normatives,
--   'nt_pdf' = PDF de NT descoberto nos portais) e `metadata` (título,
--   descrição, versão, vigência e tipos de documento lidos da listagem).
-- * legal_sources ganha metadados de documento técnico, para listar as NTs
--   e abrir o PDF guardado no bucket privado 'legal-sources'.
-- * rejection_code_catalog ganha a regra de validação de onde veio cada
--   código (ex.: UB56-10 → 1037 "Alíquota da CBS inválida").
-- ============================================================================

ALTER TABLE public.scrape_targets
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'page'
    CHECK (kind IN ('page', 'nt_pdf')),
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_scrape_targets_kind_queue
  ON public.scrape_targets (kind, ativo, ultimo_status, ultima_execucao);

ALTER TABLE public.legal_sources
  ADD COLUMN IF NOT EXISTS codigo_documento TEXT NULL,   -- ex.: 'NT 2025.002'
  ADD COLUMN IF NOT EXISTS versao_documento TEXT NULL,   -- ex.: '1.61'
  ADD COLUMN IF NOT EXISTS doc_types TEXT[] NOT NULL DEFAULT '{}', -- ex.: {nfe,nfce}
  ADD COLUMN IF NOT EXISTS descricao TEXT NULL,
  ADD COLUMN IF NOT EXISTS arquivo_bytes BIGINT NULL;

CREATE INDEX IF NOT EXISTS idx_legal_sources_tipo_data
  ON public.legal_sources (tipo_fonte, vigente, data_publicacao DESC);
CREATE INDEX IF NOT EXISTS idx_legal_sources_url
  ON public.legal_sources (url);

ALTER TABLE public.rejection_code_catalog
  ADD COLUMN IF NOT EXISTS regra_validacao TEXT NULL,  -- ex.: 'UB56-10'
  ADD COLUMN IF NOT EXISTS modelos TEXT NULL,          -- ex.: '55/65'
  ADD COLUMN IF NOT EXISTS aplicacao TEXT NULL,        -- 'Obrig.' | 'Facult.'
  ADD COLUMN IF NOT EXISTS descricao_regra TEXT NULL;  -- texto integral da regra

-- Uma regra extraída por (fonte, regra, código, tipo de documento, texto):
-- reprocessar a mesma NT não duplica. O texto entra na chave porque as NTs
-- de CT-e/BP-e/MDF-e não numeram as regras e o mesmo cStat aparece em
-- regras diferentes.
CREATE UNIQUE INDEX IF NOT EXISTS uq_rejection_catalog_source_rule
  ON public.rejection_code_catalog (
    source_id, coalesce(regra_validacao, ''), codigo_rejeicao, doc_type, md5(coalesce(descricao_regra, ''))
  );

-- Busca de NTs por número/título na base normativa.
CREATE INDEX IF NOT EXISTS idx_legal_sources_codigo_documento
  ON public.legal_sources (codigo_documento) WHERE codigo_documento IS NOT NULL;
