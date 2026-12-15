-- search_passages mais leve. Aplicada em produção em 15/12/2026, depois de
-- VACUUM ANALYZE em source_passages e legal_sources.
--
-- Os termos são unidos com OU, então uma pergunta comum casa quase todos os
-- trechos (5.025 num teste). A versão anterior levava o texto inteiro de cada
-- um pela ordenação por fonte e gravava em disco (work_mem estourado em toda
-- chamada). Agora a pontuação e a ordenação usam só id, fonte e tsv; o texto e
-- o trecho destacado (ts_headline, o passo mais caro) saem apenas das linhas
-- devolvidas. Mesma assinatura, mesmo resultado.

CREATE OR REPLACE FUNCTION public.search_passages(p_q text, p_doc_type text DEFAULT NULL::text, p_include_pending boolean DEFAULT false, p_limit integer DEFAULT 8)
 RETURNS TABLE(passage_id bigint, source_id uuid, pagina integer, trecho text, texto text, score double precision, termos_encontrados integer, termos_total integer, titulo text, codigo_documento text, versao_documento text, tipo_fonte text, doc_types text[], data_publicacao date, tem_arquivo boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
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
  WITH terms AS MATERIALIZED (
    SELECT tq,
           ln(v_n::float8 / greatest(1, (SELECT count(*) FROM public.source_passages sp2 WHERE sp2.tsv @@ x.tq))) + 0.05 AS idf
    FROM (
      SELECT to_tsquery('simple', quote_literal(lexeme)) AS tq
      FROM unnest(to_tsvector('public.pt_unaccent'::regconfig, left(coalesce(p_q, ''), 600)))
      LIMIT 24
    ) x
  ),
  fontes AS MATERIALIZED (
    SELECT ls.id
    FROM public.legal_sources ls
    WHERE coalesce(ls.vigente, TRUE)
      AND (p_include_pending OR ls.pii_review_status IN ('clean', 'anonymized'))
      AND (p_doc_type IS NULL OR ls.doc_types IS NULL OR cardinality(ls.doc_types) = 0 OR p_doc_type = ANY (ls.doc_types))
  ),
  scored AS (
    SELECT sp.id, sp.source_id,
           (SELECT coalesce(sum(t.idf), 0) FROM terms t WHERE sp.tsv @@ t.tq) + ts_rank_cd(sp.tsv, v_any) AS sc,
           (SELECT count(*) FROM terms t WHERE sp.tsv @@ t.tq)::int AS hits
    FROM public.source_passages sp
    WHERE sp.tsv @@ v_any
      AND sp.source_id IN (SELECT f.id FROM fontes f)
  ),
  top AS MATERIALIZED (
    SELECT r.id, r.sc, r.hits
    FROM (
      SELECT s.id, s.sc, s.hits, row_number() OVER (PARTITION BY s.source_id ORDER BY s.sc DESC) AS rn
      FROM scored s
    ) r
    WHERE r.rn <= 2
    ORDER BY r.sc DESC
    LIMIT greatest(1, least(p_limit, 20))
  )
  SELECT sp.id, sp.source_id, sp.pagina,
         ts_headline('public.pt_unaccent'::regconfig, sp.texto, v_any,
           'StartSel=⟦, StopSel=⟧, MaxFragments=2, MinWords=12, MaxWords=38, FragmentDelimiter=" … "'),
         sp.texto, top.sc, top.hits, v_terms,
         ls.titulo, ls.codigo_documento, ls.versao_documento, ls.tipo_fonte, ls.doc_types,
         ls.data_publicacao, (ls.arquivo_original_url IS NOT NULL)
  FROM top
  JOIN public.source_passages sp ON sp.id = top.id
  JOIN public.legal_sources ls ON ls.id = sp.source_id
  ORDER BY top.sc DESC;
END;
$function$;
