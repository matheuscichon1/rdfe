-- ============================================================================
-- 023: cruzamento rejeição → campo do XML → campo da Focus → campo/rota do CAVOK,
-- regras de erro da NFS-e Nacional, busca por texto e painel das bases.
--
--   * nt_leiaute_campos    — leiaute (ID da NT → tag, grupo pai, tipo, tamanho);
--                            NF-e: MOC Anexo I + NTs; NFS-e: planilha Anexo VI.
--   * cavok_campos_tags    — cópia de docs/data/cavok-campos.json (tela, campo, rota).
--   * rejeicao_cruzamento  — uma linha por regra: tag, grupo, campo Focus e
--                            tela/campo/rota do CAVOK. Refeita pelo script
--                            sync-fontes-referencia.ts (fonte "cruzamento").
--   * rejection_code_catalog ganha tag_xml/caminho_xml (NFS-e já vem com eles).
--   * Funções: aplicar_codigos_focus (script), aprovar_campos_focus (revisor),
--     buscar_referencia_texto (busca sem código) e painel_referencias (Painel).
-- Nada aqui apaga dados existentes.
-- ============================================================================

-- 1. Leiaute ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.nt_leiaute_campos (
  familia TEXT NOT NULL,                 -- 'nfe' (NF-e/NFC-e), 'nfse', 'cte', 'mdfe'
  id_campo TEXT NOT NULL,                -- 'X04' (NFS-e: caminho + tag)
  tag TEXT NOT NULL,
  ele TEXT NULL,
  pai TEXT NULL,                         -- ID do grupo pai (NFS-e: caminho)
  tipo TEXT NULL,
  ocorrencia TEXT NULL,
  tamanho TEXT NULL,
  descricao TEXT NULL,
  fonte TEXT NOT NULL,                   -- 'moc', 'nt', 'regra', 'anexo_vi'
  fonte_url TEXT NULL,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (familia, id_campo)
);
CREATE INDEX IF NOT EXISTS idx_nt_leiaute_tag ON public.nt_leiaute_campos (familia, tag);

-- 2. Dicionário do CAVOK ----------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cavok_campos_tags (
  tela TEXT NOT NULL,
  campo TEXT NOT NULL,
  tag TEXT NOT NULL,                     -- 'CFOP' ou 'dest/CNPJ'
  rota TEXT NULL,
  menu TEXT NULL,
  confirmar BOOLEAN NOT NULL DEFAULT false,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tela, campo, tag)
);
CREATE INDEX IF NOT EXISTS idx_cavok_campos_tag ON public.cavok_campos_tags (tag);

-- 3. Cruzamento -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rejeicao_cruzamento (
  id BIGSERIAL PRIMARY KEY,
  codigo_rejeicao TEXT NOT NULL,
  doc_type TEXT NOT NULL,
  regra_validacao TEXT NULL,
  id_campo TEXT NULL,
  tag_xml TEXT NOT NULL,
  grupo_xml TEXT NULL,
  descricao_campo TEXT NULL,
  focus_field_path TEXT NULL,
  focus_mapping_id UUID NULL REFERENCES public.focus_field_mapping(id) ON DELETE SET NULL,
  cavok_tela TEXT NULL,
  cavok_campo TEXT NULL,
  cavok_rota TEXT NULL,
  cavok_menu TEXT NULL,
  cavok_confirmar BOOLEAN NOT NULL DEFAULT false,
  origem TEXT NOT NULL,                  -- 'leiaute', 'regra', 'anexo_vi', 'texto'
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_rejeicao_cruzamento_cod ON public.rejeicao_cruzamento (codigo_rejeicao, doc_type);

-- 4. Catálogo: campo do XML direto na regra (NFS-e) ------------------------
ALTER TABLE public.rejection_code_catalog
  ADD COLUMN IF NOT EXISTS tag_xml TEXT NULL,
  ADD COLUMN IF NOT EXISTS caminho_xml TEXT NULL;

-- 5. Busca por texto --------------------------------------------------------
ALTER TABLE public.rejeicoes_explicadas
  ADD COLUMN IF NOT EXISTS busca TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('portuguese', coalesce(titulo, '') || ' ' || coalesce(motivo, '') || ' ' || coalesce(solucao, ''))
  ) STORED;
CREATE INDEX IF NOT EXISTS idx_rejeicoes_explicadas_busca ON public.rejeicoes_explicadas USING GIN (busca);
CREATE INDEX IF NOT EXISTS idx_rejection_catalog_busca ON public.rejection_code_catalog
  USING GIN (to_tsvector('portuguese', coalesce(mensagem_oficial, '') || ' ' || coalesce(descricao_regra, '')));

CREATE INDEX IF NOT EXISTS idx_focus_mapping_tag_ativo
  ON public.focus_field_mapping (doc_type, xml_tag_equivalente) WHERE vigencia_fim IS NULL;

-- 6. RLS --------------------------------------------------------------------
ALTER TABLE public.nt_leiaute_campos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cavok_campos_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rejeicao_cruzamento ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS nt_leiaute_read ON public.nt_leiaute_campos;
CREATE POLICY nt_leiaute_read ON public.nt_leiaute_campos FOR SELECT USING (true);
DROP POLICY IF EXISTS cavok_campos_read ON public.cavok_campos_tags;
CREATE POLICY cavok_campos_read ON public.cavok_campos_tags FOR SELECT USING (true);
DROP POLICY IF EXISTS rejeicao_cruzamento_read ON public.rejeicao_cruzamento;
CREATE POLICY rejeicao_cruzamento_read ON public.rejeicao_cruzamento FOR SELECT USING (true);

REVOKE INSERT, UPDATE, DELETE ON public.nt_leiaute_campos, public.cavok_campos_tags, public.rejeicao_cruzamento
  FROM anon, authenticated;
GRANT SELECT ON public.nt_leiaute_campos, public.cavok_campos_tags, public.rejeicao_cruzamento TO anon, authenticated;

-- 7. Funções ----------------------------------------------------------------

-- Liga os códigos de rejeição aos campos da Focus (usado pelo POST /v1/validate
-- para achar o campo suspeito). Só o service role do script chama.
CREATE OR REPLACE FUNCTION public.aplicar_codigos_focus(p_itens JSONB)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_n INTEGER;
BEGIN
  UPDATE public.focus_field_mapping f
     SET rejection_codes_relacionados = x.codigos
    FROM (
      SELECT (e->>'id')::uuid AS id,
             ARRAY(SELECT DISTINCT jsonb_array_elements_text(e->'codigos') ORDER BY 1) AS codigos
        FROM jsonb_array_elements(p_itens) e
    ) x
   WHERE f.id = x.id AND f.rejection_codes_relacionados IS DISTINCT FROM x.codigos;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.aplicar_codigos_focus(JSONB) FROM PUBLIC, anon, authenticated;

-- Aprovação em lote dos campos propostos pelo raspador da Focus.
CREATE OR REPLACE FUNCTION public.aprovar_campos_focus(p_doc_type TEXT DEFAULT NULL, p_min_confianca NUMERIC DEFAULT 0.9)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_n INTEGER;
BEGIN
  IF NOT public.is_reviewer_or_admin() THEN
    RAISE EXCEPTION 'Só revisor ou admin aprova campos.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.focus_field_mapping
     SET status = 'approved', precisa_revisao = false
   WHERE status = 'pending_review'
     AND vigencia_fim IS NULL
     AND xml_tag_equivalente IS NOT NULL
     AND mapping_confidence >= coalesce(p_min_confianca, 0.9)
     AND (p_doc_type IS NULL OR p_doc_type = '' OR doc_type = p_doc_type);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.aprovar_campos_focus(TEXT, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aprovar_campos_focus(TEXT, NUMERIC) TO authenticated;

-- Busca por texto quando o erro não traz código (erros da Focus, de prefeitura,
-- de schema): artigos explicados e mensagens/regras oficiais mais parecidas.
CREATE OR REPLACE FUNCTION public.buscar_referencia_texto(p_texto TEXT, p_doc_type TEXT DEFAULT NULL, p_limite INTEGER DEFAULT 5)
RETURNS TABLE (origem TEXT, codigo_rejeicao TEXT, doc_type TEXT, titulo TEXT, trecho TEXT, url TEXT, rank REAL)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  WITH q AS (SELECT websearch_to_tsquery('portuguese', left(coalesce(p_texto, ''), 500)) AS q),
  web AS (
    SELECT 'webmania'::text, r.codigo_rejeicao, r.doc_type, r.titulo, left(coalesce(r.solucao, r.motivo), 400), r.url,
           ts_rank(r.busca, q.q)
      FROM public.rejeicoes_explicadas r, q
     WHERE r.ativo AND r.busca @@ q.q
       AND (p_doc_type IS NULL OR r.doc_type IS NULL OR r.doc_type = p_doc_type)
     ORDER BY 7 DESC LIMIT greatest(1, least(coalesce(p_limite, 5), 20))
  ),
  oficial AS (
    SELECT DISTINCT ON (c.codigo_rejeicao) 'catalogo'::text, c.codigo_rejeicao, c.doc_type, c.mensagem_oficial,
           left(coalesce(c.descricao_regra, ''), 400), NULL::text,
           ts_rank(to_tsvector('portuguese', coalesce(c.mensagem_oficial, '') || ' ' || coalesce(c.descricao_regra, '')), q.q)
      FROM public.rejection_code_catalog c, q
     WHERE c.vigente
       AND to_tsvector('portuguese', coalesce(c.mensagem_oficial, '') || ' ' || coalesce(c.descricao_regra, '')) @@ q.q
       AND (p_doc_type IS NULL OR c.doc_type = p_doc_type)
     ORDER BY c.codigo_rejeicao, 7 DESC
  )
  SELECT * FROM (
    SELECT * FROM web
    UNION ALL
    SELECT * FROM (SELECT * FROM oficial ORDER BY 7 DESC LIMIT greatest(1, least(coalesce(p_limite, 5), 20))) o
  ) t
  ORDER BY 7 DESC
  LIMIT greatest(1, least(coalesce(p_limite, 5), 20)) * 2;
$$;
GRANT EXECUTE ON FUNCTION public.buscar_referencia_texto(TEXT, TEXT, INTEGER) TO anon, authenticated;

-- Painel: estado das bases de referência, cobertura do cruzamento e o que a
-- equipe consultou que ainda não tem explicação ou caminho no CAVOK.
CREATE OR REPLACE FUNCTION public.painel_referencias(p_dias INTEGER DEFAULT 30)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_desde TIMESTAMPTZ := now() - make_interval(days => greatest(1, least(coalesce(p_dias, 30), 365)));
  v JSONB;
BEGIN
  IF NOT public.is_reviewer_or_admin() THEN
    RAISE EXCEPTION 'Painel disponível só para revisor ou admin.' USING ERRCODE = '42501';
  END IF;
  WITH cods AS (
    SELECT cod, count(*)::INT AS consultas
      FROM public.consultas c,
           LATERAL jsonb_array_elements_text(
             CASE WHEN jsonb_typeof(c.resumo->'codigos_todos') = 'array' THEN c.resumo->'codigos_todos'
                  WHEN jsonb_typeof(c.resumo->'codigos') = 'array' THEN c.resumo->'codigos'
                  ELSE '[]'::jsonb END) AS cod
     WHERE c.created_at >= v_desde AND c.modo = 'validar'
     GROUP BY cod
  ),
  fb AS (
    SELECT codigo_rejeicao AS cod, count(*) FILTER (WHERE resolveu)::INT AS sim, count(*) FILTER (WHERE NOT resolveu)::INT AS nao
      FROM public.feedback_diagnostico WHERE created_at >= v_desde GROUP BY 1
  ),
  top AS (
    SELECT c.cod, c.consultas,
           EXISTS (SELECT 1 FROM public.rejeicoes_explicadas r WHERE r.codigo_rejeicao = c.cod AND r.ativo) AS tem_explicacao,
           EXISTS (SELECT 1 FROM public.rejeicao_cruzamento x WHERE x.codigo_rejeicao = c.cod AND x.cavok_rota IS NOT NULL) AS tem_cavok,
           coalesce(fb.sim, 0) AS resolveu, coalesce(fb.nao, 0) AS nao_resolveu
      FROM cods c LEFT JOIN fb ON fb.cod = c.cod
  )
  SELECT jsonb_build_object(
    'bases', jsonb_build_object(
      'rejeicoes_explicadas', (SELECT count(*) FROM public.rejeicoes_explicadas WHERE ativo),
      'cclasstrib', (SELECT count(*) FROM public.cff_classificacao_tributaria),
      'locais_operacao', (SELECT count(*) FROM public.cff_locais_operacao),
      'municipios_nfse', (SELECT count(*) FROM public.nfse_municipios_integrados WHERE ativo),
      'leiaute', (SELECT count(*) FROM public.nt_leiaute_campos),
      'regras_nfse', (SELECT count(DISTINCT codigo_rejeicao) FROM public.rejection_code_catalog WHERE vigente AND doc_type = 'nfse')
    ),
    'ultima_coleta', (SELECT jsonb_object_agg(t.metadata->>'fonte', jsonb_build_object('quando', t.ultima_execucao, 'status', t.ultimo_status))
                        FROM public.scrape_targets t WHERE t.kind = 'referencia' AND t.metadata ? 'fonte'),
    'campos_focus', coalesce((SELECT jsonb_agg(jsonb_build_object('doc_type', doc_type, 'pendentes', pend, 'aprovados', aprov) ORDER BY doc_type)
                       FROM (SELECT doc_type, count(*) FILTER (WHERE status = 'pending_review')::INT pend,
                                    count(*) FILTER (WHERE status = 'approved')::INT aprov
                               FROM public.focus_field_mapping WHERE vigencia_fim IS NULL GROUP BY doc_type) f), '[]'::jsonb),
    'cobertura', coalesce((SELECT jsonb_agg(jsonb_build_object('doc_type', d.doc_type, 'codigos', d.codigos, 'com_campo', d.com_campo,
                                  'com_focus', d.com_focus, 'com_cavok', d.com_cavok, 'com_explicacao', d.com_expl) ORDER BY d.doc_type)
                     FROM (SELECT c.doc_type, count(DISTINCT c.codigo_rejeicao)::INT codigos,
                                  count(DISTINCT x.codigo_rejeicao)::INT com_campo,
                                  count(DISTINCT x.codigo_rejeicao) FILTER (WHERE x.focus_field_path IS NOT NULL)::INT com_focus,
                                  count(DISTINCT x.codigo_rejeicao) FILTER (WHERE x.cavok_rota IS NOT NULL)::INT com_cavok,
                                  count(DISTINCT c.codigo_rejeicao) FILTER (WHERE EXISTS (SELECT 1 FROM public.rejeicoes_explicadas r
                                        WHERE r.codigo_rejeicao = c.codigo_rejeicao AND r.ativo))::INT com_expl
                             FROM public.rejection_code_catalog c
                             LEFT JOIN public.rejeicao_cruzamento x ON x.codigo_rejeicao = c.codigo_rejeicao AND x.doc_type = c.doc_type
                            WHERE c.vigente GROUP BY c.doc_type) d), '[]'::jsonb),
    'consultados_sem_resposta', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.consultas DESC)
                     FROM (SELECT * FROM top WHERE NOT tem_explicacao OR NOT tem_cavok ORDER BY consultas DESC LIMIT 15) t), '[]'::jsonb),
    'resolveu_por_codigo', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.resolveu + t.nao_resolveu DESC)
                     FROM (SELECT * FROM top WHERE resolveu + nao_resolveu > 0 ORDER BY resolveu + nao_resolveu DESC LIMIT 15) t), '[]'::jsonb)
  ) INTO v;
  RETURN v;
END;
$$;
REVOKE ALL ON FUNCTION public.painel_referencias(INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.painel_referencias(INTEGER) TO authenticated;

-- 8. Alvos de raspagem novos -------------------------------------------------
INSERT INTO public.scrape_targets (url, esfera, fonte_tipo, kind, ativo, metadata) VALUES
  ('https://www.nfe.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=ndIjl+iEFdE=', 'Nacional', 'Leiaute NF-e (MOC Anexo I)', 'referencia', true,
     '{"fonte": "leiaute_nfe", "tabela": "nt_leiaute_campos"}'),
  ('https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc#anexo-vi', 'Nacional', 'Regras NFS-e (Anexo VI)', 'referencia', true,
     '{"fonte": "nfse_regras", "tabela": "rejection_code_catalog"}'),
  ('cavok://docs/data/cavok-campos.json', 'Nacional', 'Dicionário de campos do CAVOK', 'referencia', true,
     '{"fonte": "cavok_dicionario", "tabela": "cavok_campos_tags"}'),
  ('cavok://rejeicao_cruzamento', 'Nacional', 'Cruzamento rejeição x campo x CAVOK', 'referencia', true,
     '{"fonte": "cruzamento", "tabela": "rejeicao_cruzamento"}')
ON CONFLICT (url) DO NOTHING;

-- 9. Feedback "resolveu?" também para os códigos E1234 da NFS-e Nacional.
ALTER TABLE public.feedback_diagnostico DROP CONSTRAINT IF EXISTS feedback_diagnostico_codigo_rejeicao_check;
ALTER TABLE public.feedback_diagnostico
  ADD CONSTRAINT feedback_diagnostico_codigo_rejeicao_check CHECK (codigo_rejeicao ~ '^([0-9]{3,4}|E[0-9]{4})$');
