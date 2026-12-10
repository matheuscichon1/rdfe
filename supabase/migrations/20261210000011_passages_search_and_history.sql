-- Busca em linguagem natural na base normativa (modo "Perguntar") e
-- histórico de consultas por usuário.
--
-- 1. source_passages: o texto de cada fonte quebrado por página e em trechos
--    de ~1.200 caracteres, com tsvector próprio. Assim a resposta cita a NT e
--    a página, e não o documento inteiro.
-- 2. search_passages(): busca OR ponderada pela raridade de cada termo
--    (idf), porque ts_rank sozinho favorece palavras que aparecem em toda NT
--    ("nota", "campo", "valor").
-- 3. consultas: histórico do que cada usuário já enviou, visível só a ele.

CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA extensions;

-- Português sem acento: "aliquota" encontra "alíquota".
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_ts_config c JOIN pg_namespace n ON n.oid = c.cfgnamespace
    WHERE c.cfgname = 'pt_unaccent' AND n.nspname = 'public'
  ) THEN
    CREATE TEXT SEARCH CONFIGURATION public.pt_unaccent (COPY = pg_catalog.portuguese);
    ALTER TEXT SEARCH CONFIGURATION public.pt_unaccent
      ALTER MAPPING FOR hword, hword_part, word WITH extensions.unaccent, portuguese_stem;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.source_passages (
  id BIGSERIAL PRIMARY KEY,
  source_id UUID NOT NULL REFERENCES public.legal_sources(id) ON DELETE CASCADE,
  pagina INT NOT NULL,
  ordem INT NOT NULL,
  texto TEXT NOT NULL,
  tsv TSVECTOR GENERATED ALWAYS AS (to_tsvector('public.pt_unaccent'::regconfig, texto)) STORED,
  UNIQUE (source_id, pagina, ordem)
);
CREATE INDEX IF NOT EXISTS idx_source_passages_tsv ON public.source_passages USING GIN (tsv);
CREATE INDEX IF NOT EXISTS idx_source_passages_source ON public.source_passages (source_id);

-- Sem políticas: só o service role (a API) lê. A API reaplica o filtro de LGPD.
ALTER TABLE public.source_passages ENABLE ROW LEVEL SECURITY;

-- Quebra o texto da fonte em trechos. O extrator (pdf-parse) separa as
-- páginas por linha em branco, então cada bloco entre "\n\n" é uma página.
CREATE OR REPLACE FUNCTION public.rebuild_source_passages(p_source_id UUID)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_text TEXT;
  v_pages TEXT[];
  v_offset INT;
  v_i INT;
  v_page TEXT;
  v_line TEXT;
  v_buf TEXT;
  v_pagina INT := 0;
  v_ordem INT;
  v_total INT := 0;
BEGIN
  DELETE FROM public.source_passages WHERE source_id = p_source_id;
  SELECT texto_extraido INTO v_text FROM public.legal_sources WHERE id = p_source_id;
  IF v_text IS NULL OR length(v_text) = 0 THEN
    RETURN 0;
  END IF;

  -- O pdf-parse começa o texto com "\n\n" (primeiro bloco vazio) e junta as
  -- páginas com "\n\n" exatamente; dentro da página as linhas vêm com um só
  -- "\n". O índice do bloco é, então, o número da página do PDF.
  v_pages := string_to_array(v_text, E'\n\n');
  v_offset := CASE WHEN btrim(v_pages[1]) = '' THEN 1 ELSE 0 END;
  FOR v_i IN 1 .. coalesce(array_length(v_pages, 1), 0) LOOP
    v_page := v_pages[v_i];
    v_pagina := v_i - v_offset;
    IF btrim(v_page) = '' THEN CONTINUE; END IF;
    -- Pontilhados de sumário ("Título ........ 12") só atrapalham a leitura.
    v_page := regexp_replace(v_page, '\.{4,}', ' … ', 'g');
    v_buf := '';
    v_ordem := 0;
    FOREACH v_line IN ARRAY regexp_split_to_array(v_page, E'\\n') LOOP
      v_line := btrim(regexp_replace(v_line, '\s+', ' ', 'g'));
      IF v_line = '' THEN CONTINUE; END IF;
      IF length(v_buf) > 0 AND length(v_buf) + length(v_line) > 1200 THEN
        v_ordem := v_ordem + 1;
        INSERT INTO public.source_passages (source_id, pagina, ordem, texto)
        VALUES (p_source_id, v_pagina, v_ordem, v_buf);
        v_total := v_total + 1;
        v_buf := '';
      END IF;
      v_buf := CASE WHEN v_buf = '' THEN v_line ELSE v_buf || E'\n' || v_line END;
    END LOOP;
    IF length(btrim(v_buf)) >= 40 THEN
      v_ordem := v_ordem + 1;
      INSERT INTO public.source_passages (source_id, pagina, ordem, texto)
      VALUES (p_source_id, v_pagina, v_ordem, v_buf);
      v_total := v_total + 1;
    END IF;
  END LOOP;
  RETURN v_total;
END;
$$;

REVOKE ALL ON FUNCTION public.rebuild_source_passages(UUID) FROM PUBLIC, anon, authenticated;

-- Mantém os trechos em dia quando o texto muda (inclui a anonimização de PII,
-- que reescreve texto_extraido: os trechos nunca guardam o texto antigo).
CREATE OR REPLACE FUNCTION public.trg_legal_sources_passages()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.rebuild_source_passages(NEW.id);
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS legal_sources_passages_ins ON public.legal_sources;
CREATE TRIGGER legal_sources_passages_ins
  AFTER INSERT ON public.legal_sources
  FOR EACH ROW EXECUTE FUNCTION public.trg_legal_sources_passages();

DROP TRIGGER IF EXISTS legal_sources_passages_upd ON public.legal_sources;
CREATE TRIGGER legal_sources_passages_upd
  AFTER UPDATE OF texto_extraido ON public.legal_sources
  FOR EACH ROW
  WHEN (OLD.texto_extraido IS DISTINCT FROM NEW.texto_extraido)
  EXECUTE FUNCTION public.trg_legal_sources_passages();

-- Carga inicial das fontes que já existem.
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT id FROM public.legal_sources LOOP
    PERFORM public.rebuild_source_passages(r.id);
  END LOOP;
END $$;

-- Busca: OR entre os termos da pergunta, pontuando cada trecho pela soma do
-- idf dos termos que ele contém (termo raro vale mais), com ts_rank_cd como
-- desempate. No máximo 2 trechos por fonte, para a resposta não repetir a
-- mesma NT.
CREATE OR REPLACE FUNCTION public.search_passages(
  p_q TEXT,
  p_doc_type TEXT DEFAULT NULL,
  p_include_pending BOOLEAN DEFAULT FALSE,
  p_limit INT DEFAULT 8
)
RETURNS TABLE (
  passage_id BIGINT,
  source_id UUID,
  pagina INT,
  trecho TEXT,
  texto TEXT,
  score DOUBLE PRECISION,
  termos_encontrados INT,
  termos_total INT,
  titulo TEXT,
  codigo_documento TEXT,
  versao_documento TEXT,
  tipo_fonte TEXT,
  doc_types TEXT[],
  data_publicacao DATE,
  tem_arquivo BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
#variable_conflict use_column
DECLARE
  v_n BIGINT;
  v_any TSQUERY;
  v_terms INT;
BEGIN
  SELECT count(*) INTO v_n FROM public.source_passages;
  IF v_n = 0 THEN RETURN; END IF;

  SELECT count(*), to_tsquery('simple', string_agg(quote_literal(t.lexeme), ' | '))
    INTO v_terms, v_any
  FROM (
    SELECT lexeme FROM unnest(to_tsvector('public.pt_unaccent'::regconfig, left(coalesce(p_q, ''), 600)))
    LIMIT 24
  ) t;
  IF v_terms = 0 OR v_any IS NULL THEN RETURN; END IF;

  RETURN QUERY
  WITH terms AS (
    SELECT tq,
           ln(v_n::float8 / greatest(1, (SELECT count(*) FROM public.source_passages sp2 WHERE sp2.tsv @@ x.tq))) + 0.05 AS idf
    FROM (
      SELECT to_tsquery('simple', quote_literal(lexeme)) AS tq
      FROM unnest(to_tsvector('public.pt_unaccent'::regconfig, left(coalesce(p_q, ''), 600)))
      LIMIT 24
    ) x
  ),
  cand AS (
    SELECT sp.id, sp.source_id, sp.pagina, sp.texto, sp.tsv,
           ls.titulo, ls.codigo_documento, ls.versao_documento, ls.tipo_fonte, ls.doc_types,
           ls.data_publicacao, (ls.arquivo_original_url IS NOT NULL) AS tem_arquivo
    FROM public.source_passages sp
    JOIN public.legal_sources ls ON ls.id = sp.source_id
    WHERE sp.tsv @@ v_any
      AND coalesce(ls.vigente, TRUE)
      AND (p_include_pending OR ls.pii_review_status IN ('clean', 'anonymized'))
      AND (p_doc_type IS NULL OR ls.doc_types IS NULL OR cardinality(ls.doc_types) = 0 OR p_doc_type = ANY (ls.doc_types))
  ),
  scored AS (
    SELECT c.*,
           (SELECT coalesce(sum(t.idf), 0) FROM terms t WHERE c.tsv @@ t.tq) + ts_rank_cd(c.tsv, v_any) AS sc,
           (SELECT count(*) FROM terms t WHERE c.tsv @@ t.tq)::int AS hits
    FROM cand c
  ),
  ranked AS (
    SELECT s.*, row_number() OVER (PARTITION BY s.source_id ORDER BY s.sc DESC) AS rn
    FROM scored s
  )
  SELECT r.id, r.source_id, r.pagina,
         ts_headline('public.pt_unaccent'::regconfig, r.texto, v_any,
           'StartSel=⟦, StopSel=⟧, MaxFragments=2, MinWords=12, MaxWords=38, FragmentDelimiter=" … "'),
         r.texto, r.sc, r.hits, v_terms,
         r.titulo, r.codigo_documento, r.versao_documento, r.tipo_fonte, r.doc_types,
         r.data_publicacao, r.tem_arquivo
  FROM ranked r
  WHERE r.rn <= 2
  ORDER BY r.sc DESC
  LIMIT greatest(1, least(p_limit, 20));
END;
$$;

REVOKE ALL ON FUNCTION public.search_passages(TEXT, TEXT, BOOLEAN, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_passages(TEXT, TEXT, BOOLEAN, INT) TO service_role;

-- Histórico de consultas: cada usuário vê, grava e apaga só as suas.
CREATE TABLE IF NOT EXISTS public.consultas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  modo TEXT NOT NULL CHECK (modo IN ('validar', 'perguntar')),
  entrada TEXT NOT NULL CHECK (length(entrada) BETWEEN 1 AND 20000),
  titulo TEXT CHECK (titulo IS NULL OR length(titulo) <= 300),
  doc_type TEXT,
  resumo JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_consultas_user_created ON public.consultas (user_id, created_at DESC);

ALTER TABLE public.consultas ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS consultas_select_own ON public.consultas;
CREATE POLICY consultas_select_own ON public.consultas
  FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS consultas_insert_own ON public.consultas;
CREATE POLICY consultas_insert_own ON public.consultas
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS consultas_delete_own ON public.consultas;
CREATE POLICY consultas_delete_own ON public.consultas
  FOR DELETE TO authenticated USING (user_id = auth.uid());

REVOKE ALL ON public.consultas FROM anon;
GRANT SELECT, INSERT, DELETE ON public.consultas TO authenticated;
