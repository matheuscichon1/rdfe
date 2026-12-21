-- Busca híbrida (palavra + significado) para o RAG do chat.
--
-- Embeddings gerados pelo Ollama (modelo padrão bge-m3, 1024 dimensões),
-- gravados pela rota de serviço /v1/admin/embeddings (job noturno). A busca
-- junta a lista do tsvector (search_passages) com a lista por vetor usando
-- Reciprocal Rank Fusion (RRF, k = 60). Sem embedding da pergunta, as funções
-- devolvem só o resultado por palavra: nada quebra se o Ollama estiver fora.
--
-- Tudo aqui é SECURITY DEFINER e só o service_role executa.

CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE public.source_passages     ADD COLUMN IF NOT EXISTS embedding vector(1024);
ALTER TABLE public.source_passages     ADD COLUMN IF NOT EXISTS embedding_modelo TEXT;
ALTER TABLE public.resolucoes_conversa ADD COLUMN IF NOT EXISTS embedding vector(1024);
ALTER TABLE public.resolucoes_conversa ADD COLUMN IF NOT EXISTS embedding_modelo TEXT;
ALTER TABLE public.duvidas_fiscais     ADD COLUMN IF NOT EXISTS embedding vector(1024);
ALTER TABLE public.duvidas_fiscais     ADD COLUMN IF NOT EXISTS embedding_modelo TEXT;

CREATE INDEX IF NOT EXISTS idx_source_passages_embedding
  ON public.source_passages USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS idx_resolucoes_embedding
  ON public.resolucoes_conversa USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS idx_duvidas_embedding
  ON public.duvidas_fiscais USING hnsw (embedding vector_cosine_ops);

-- Texto mudou: o embedding antigo deixa de valer e volta para a fila.
CREATE OR REPLACE FUNCTION public.limpar_embedding_se_texto_mudou()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  -- IFs aninhados: o plpgsql resolve NEW.campo mesmo do lado falso de um AND.
  IF TG_TABLE_NAME = 'source_passages' THEN
    IF NEW.texto IS DISTINCT FROM OLD.texto THEN
      NEW.embedding := NULL; NEW.embedding_modelo := NULL;
    END IF;
  ELSE
    IF NEW.pergunta IS DISTINCT FROM OLD.pergunta OR NEW.resposta IS DISTINCT FROM OLD.resposta THEN
      NEW.embedding := NULL; NEW.embedding_modelo := NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_passages_embedding ON public.source_passages;
CREATE TRIGGER trg_passages_embedding BEFORE UPDATE ON public.source_passages
  FOR EACH ROW EXECUTE FUNCTION public.limpar_embedding_se_texto_mudou();
DROP TRIGGER IF EXISTS trg_resolucoes_embedding ON public.resolucoes_conversa;
CREATE TRIGGER trg_resolucoes_embedding BEFORE UPDATE ON public.resolucoes_conversa
  FOR EACH ROW EXECUTE FUNCTION public.limpar_embedding_se_texto_mudou();
DROP TRIGGER IF EXISTS trg_duvidas_embedding ON public.duvidas_fiscais;
CREATE TRIGGER trg_duvidas_embedding BEFORE UPDATE ON public.duvidas_fiscais
  FOR EACH ROW EXECUTE FUNCTION public.limpar_embedding_se_texto_mudou();

-- Vetor chega como texto '[0.1, ...]' (PostgREST). Tamanho errado ou texto
-- inválido vira NULL, e a busca segue só por palavra.
CREATE OR REPLACE FUNCTION public.ler_vetor(p TEXT)
RETURNS vector LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE v vector;
BEGIN
  IF p IS NULL OR length(p) < 3 THEN RETURN NULL; END IF;
  v := p::vector;
  IF vector_dims(v) <> 1024 THEN RETURN NULL; END IF;
  RETURN v;
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$$;

-- Trechos: RRF entre search_passages e vizinhos por vetor, mesmos filtros de
-- vigência, revisão de PII e tipo de documento. Mesmas colunas de
-- search_passages; "score" passa a ser o RRF.
CREATE OR REPLACE FUNCTION public.buscar_trechos_hibrido(
  p_q TEXT, p_embedding TEXT, p_doc_type TEXT DEFAULT NULL,
  p_include_pending BOOLEAN DEFAULT false, p_limit INTEGER DEFAULT 20)
RETURNS TABLE(passage_id bigint, source_id uuid, pagina integer, trecho text, texto text, score double precision,
              termos_encontrados integer, termos_total integer, titulo text, codigo_documento text,
              versao_documento text, tipo_fonte text, doc_types text[], data_publicacao date, tem_arquivo boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
#variable_conflict use_column
DECLARE
  v_emb vector := public.ler_vetor(p_embedding);
  v_lim INT := greatest(1, least(coalesce(p_limit, 20), 30));
BEGIN
  IF v_emb IS NULL THEN
    RETURN QUERY SELECT * FROM public.search_passages(p_q, p_doc_type, p_include_pending, v_lim);
    RETURN;
  END IF;

  -- ef_search maior melhora o recall do HNSW com filtro.
  PERFORM set_config('hnsw.ef_search', '80', true);

  RETURN QUERY
  WITH lex AS MATERIALIZED (
    SELECT s.*, row_number() OVER (ORDER BY s.score DESC) AS rk
    FROM public.search_passages(p_q, p_doc_type, p_include_pending, 20) s
  ),
  fontes AS MATERIALIZED (
    SELECT ls.id FROM public.legal_sources ls
    WHERE coalesce(ls.vigente, TRUE)
      AND (p_include_pending OR ls.pii_review_status IN ('clean', 'anonymized'))
      AND (p_doc_type IS NULL OR ls.doc_types IS NULL OR cardinality(ls.doc_types) = 0 OR p_doc_type = ANY (ls.doc_types))
  ),
  vec AS MATERIALIZED (
    SELECT sp.id, row_number() OVER (ORDER BY sp.embedding <=> v_emb) AS rk
    FROM (
      SELECT sp.id, sp.embedding FROM public.source_passages sp
      WHERE sp.embedding IS NOT NULL AND sp.source_id IN (SELECT f.id FROM fontes f)
      ORDER BY sp.embedding <=> v_emb
      LIMIT 40
    ) sp
  ),
  fused AS (
    SELECT coalesce(l.passage_id, v.id) AS id,
           coalesce(1.0 / (60 + l.rk), 0) + coalesce(1.0 / (60 + v.rk), 0) AS rrf,
           coalesce(l.termos_encontrados, 0) AS hits
    FROM lex l FULL OUTER JOIN vec v ON v.id = l.passage_id
  ),
  top AS MATERIALIZED (
    SELECT f.id, f.rrf, f.hits FROM fused f ORDER BY f.rrf DESC LIMIT v_lim
  )
  SELECT sp.id, sp.source_id, sp.pagina,
         coalesce(l.trecho, left(sp.texto, 320)),
         sp.texto, top.rrf::float8, top.hits,
         coalesce((SELECT max(x.termos_total) FROM lex x), 0)::int,
         ls.titulo, ls.codigo_documento, ls.versao_documento, ls.tipo_fonte, ls.doc_types,
         ls.data_publicacao, (ls.arquivo_original_url IS NOT NULL)
  FROM top
  JOIN public.source_passages sp ON sp.id = top.id
  JOIN public.legal_sources ls ON ls.id = sp.source_id
  LEFT JOIN lex l ON l.passage_id = top.id
  ORDER BY top.rrf DESC;
END;
$function$;

-- Resoluções: mesmo filtro de buscar_resoluções, ranking RRF + peso por
-- aprovação e votos. Resolução que a equipe marcou como errada (mais "não"
-- que "sim") sai da lista e aparece em buscar_resolucoes_negativas.
CREATE OR REPLACE FUNCTION public.buscar_resolucoes_hibrido(
  p_q TEXT, p_embedding TEXT, p_doc_type TEXT DEFAULT NULL, p_codigos TEXT[] DEFAULT '{}', p_limit INTEGER DEFAULT 3)
RETURNS TABLE (id UUID, pergunta TEXT, resposta TEXT, passos JSONB, doc_type TEXT, codigos TEXT[], fontes JSONB,
               status TEXT, votos_sim INTEGER, confirmado_em TIMESTAMPTZ, rank REAL)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_emb vector := public.ler_vetor(p_embedding);
BEGIN
  RETURN QUERY
  WITH elegiveis AS MATERIALIZED (
    SELECT r.* FROM public.resolucoes_conversa r
    WHERE (r.status = 'aprovada' OR (r.status = 'pendente' AND r.votos_sim >= 2 AND r.votos_nao = 0))
      AND r.votos_nao <= r.votos_sim
      AND r.confirmado_em > now() - interval '365 days'
      AND (p_doc_type IS NULL OR r.doc_type IS NULL OR r.doc_type = p_doc_type)
      AND NOT EXISTS (
        SELECT 1 FROM unnest(r.source_ids) s(sid)
        LEFT JOIN public.legal_sources l ON l.id = s.sid
        WHERE l.id IS NULL OR NOT l.vigente OR l.revogado_por_source_id IS NOT NULL
      )
  ),
  lex AS (
    SELECT b.id, b.rank AS lrank, row_number() OVER (ORDER BY b.rank DESC) AS rk
    FROM public.buscar_resolucoes(p_q, p_doc_type, p_codigos, 5) b
  ),
  vec AS (
    SELECT e.id, 1 - (e.embedding <=> v_emb) AS sim,
           row_number() OVER (ORDER BY e.embedding <=> v_emb) AS rk
    FROM elegiveis e
    WHERE v_emb IS NOT NULL AND e.embedding IS NOT NULL
    ORDER BY e.embedding <=> v_emb
    LIMIT 10
  ),
  fused AS (
    SELECT coalesce(l.id, v.id) AS id,
           -- Vetor só conta acima de 0.55 de similaridade: abaixo é ruído.
           coalesce(1.0 / (60 + l.rk), 0)
             + CASE WHEN v.sim >= 0.55 THEN 1.0 / (60 + v.rk) ELSE 0 END AS rrf,
           coalesce(l.lrank, 0) AS lrank, coalesce(v.sim, 0) AS sim
    FROM lex l FULL OUTER JOIN vec v ON v.id = l.id
  )
  SELECT e.id, e.pergunta, e.resposta, e.passos, e.doc_type, e.codigos, e.fontes, e.status, e.votos_sim, e.confirmado_em,
         -- "rank" mantém a escala antiga (o chat corta em RANK_MINIMO) e
         -- soma a similaridade e o peso da aprovação.
         (greatest(f.lrank, f.sim) + CASE WHEN e.status = 'aprovada' THEN 0.1 ELSE 0 END
           + least(e.votos_sim, 5) * 0.02)::REAL
  FROM fused f JOIN elegiveis e ON e.id = f.id
  WHERE f.rrf > 0
  ORDER BY f.rrf DESC, e.confirmado_em DESC
  LIMIT greatest(1, least(p_limit, 5));
END;
$$;

-- Respostas que a equipe reprovou e que se parecem com a pergunta: entram no
-- prompt como "não repetir".
CREATE OR REPLACE FUNCTION public.buscar_resolucoes_negativas(p_embedding TEXT, p_doc_type TEXT DEFAULT NULL, p_limit INTEGER DEFAULT 2)
RETURNS TABLE (id UUID, pergunta TEXT, resposta TEXT, motivo TEXT, similaridade REAL)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_emb vector := public.ler_vetor(p_embedding);
BEGIN
  IF v_emb IS NULL THEN RETURN; END IF;
  RETURN QUERY
  SELECT r.id, r.pergunta, r.resposta, r.motivo, (1 - (r.embedding <=> v_emb))::REAL
  FROM public.resolucoes_conversa r
  WHERE r.embedding IS NOT NULL
    AND r.votos_nao > r.votos_sim
    AND (p_doc_type IS NULL OR r.doc_type IS NULL OR r.doc_type = p_doc_type)
    AND 1 - (r.embedding <=> v_emb) >= 0.75
  ORDER BY r.embedding <=> v_emb
  LIMIT greatest(1, least(p_limit, 3));
END;
$$;

-- Fila do backfill: o que ainda não tem embedding do modelo atual.
CREATE OR REPLACE FUNCTION public.pendentes_embedding(p_tabela TEXT, p_modelo TEXT, p_limit INTEGER DEFAULT 64)
RETURNS TABLE (id TEXT, texto TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_lim INT := greatest(1, least(coalesce(p_limit, 64), 256));
BEGIN
  IF p_tabela = 'source_passages' THEN
    RETURN QUERY SELECT sp.id::text, left(sp.texto, 4000) FROM public.source_passages sp
      WHERE sp.embedding IS NULL OR sp.embedding_modelo IS DISTINCT FROM p_modelo
      ORDER BY sp.id LIMIT v_lim;
  ELSIF p_tabela = 'resolucoes_conversa' THEN
    RETURN QUERY SELECT r.id::text, left(r.pergunta || E'\n' || r.resposta, 4000) FROM public.resolucoes_conversa r
      WHERE r.embedding IS NULL OR r.embedding_modelo IS DISTINCT FROM p_modelo
      ORDER BY r.created_at LIMIT v_lim;
  ELSIF p_tabela = 'duvidas_fiscais' THEN
    RETURN QUERY SELECT d.id::text, left(d.pergunta || E'\n' || d.resposta, 4000) FROM public.duvidas_fiscais d
      WHERE d.embedding IS NULL OR d.embedding_modelo IS DISTINCT FROM p_modelo
      ORDER BY d.id LIMIT v_lim;
  ELSE
    RAISE EXCEPTION 'tabela inválida: %', p_tabela;
  END IF;
END;
$$;

-- Grava um lote: p_itens = [{"id": "...", "v": "[...]"}]. Vetor inválido é ignorado.
CREATE OR REPLACE FUNCTION public.gravar_embeddings(p_tabela TEXT, p_modelo TEXT, p_itens JSONB)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  it JSONB;
  v vector;
  n INT := 0;
BEGIN
  IF p_tabela NOT IN ('source_passages', 'resolucoes_conversa', 'duvidas_fiscais') THEN
    RAISE EXCEPTION 'tabela inválida: %', p_tabela;
  END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(p_itens, '[]'::jsonb)) LOOP
    v := public.ler_vetor(it->>'v');
    CONTINUE WHEN v IS NULL;
    IF p_tabela = 'source_passages' THEN
      UPDATE public.source_passages SET embedding = v, embedding_modelo = p_modelo WHERE id = (it->>'id')::bigint;
    ELSIF p_tabela = 'resolucoes_conversa' THEN
      UPDATE public.resolucoes_conversa SET embedding = v, embedding_modelo = p_modelo WHERE id = (it->>'id')::uuid;
    ELSE
      UPDATE public.duvidas_fiscais SET embedding = v, embedding_modelo = p_modelo WHERE id::text = it->>'id';
    END IF;
    IF FOUND THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION public.ler_vetor(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.buscar_trechos_hibrido(TEXT, TEXT, TEXT, BOOLEAN, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.buscar_resolucoes_hibrido(TEXT, TEXT, TEXT, TEXT[], INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.buscar_resolucoes_negativas(TEXT, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pendentes_embedding(TEXT, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gravar_embeddings(TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ler_vetor(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.buscar_trechos_hibrido(TEXT, TEXT, TEXT, BOOLEAN, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.buscar_resolucoes_hibrido(TEXT, TEXT, TEXT, TEXT[], INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.buscar_resolucoes_negativas(TEXT, TEXT, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.pendentes_embedding(TEXT, TEXT, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.gravar_embeddings(TEXT, TEXT, JSONB) TO service_role;
