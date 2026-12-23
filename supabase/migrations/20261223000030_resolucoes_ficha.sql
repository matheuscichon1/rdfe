-- Ficha de solução nas resoluções (notebooklm/ficha.py).
--
-- A ficha é a resposta de uma rejeição em campos fixos: causa, telas e
-- campos do CAVOK, passos, "se não resolver" e reenvio. O agente do
-- NotebookLM a confere contra o catálogo do CAVOK antes de gravar; o chat
-- monta o laudo a partir dela quando existe. Sem ficha, nada muda.
--
-- registrar_resolucao ganha p_ficha (opcional: quem chama sem ela continua
-- funcionando, e um voto "Sim" não apaga a ficha já gravada).
-- buscar_resolucoes devolve a ficha.

ALTER TABLE public.resolucoes_conversa ADD COLUMN IF NOT EXISTS ficha JSONB
  CHECK (ficha IS NULL OR jsonb_typeof(ficha) = 'object');

DROP FUNCTION IF EXISTS public.registrar_resolucao(UUID, BOOLEAN, TEXT, JSONB, TEXT, JSONB, TEXT, TEXT[], UUID[], JSONB);
CREATE FUNCTION public.registrar_resolucao(
  p_user_id UUID, p_revisor BOOLEAN, p_pergunta TEXT, p_conversa JSONB, p_resposta TEXT, p_passos JSONB,
  p_doc_type TEXT, p_codigos TEXT[], p_source_ids UUID[], p_fontes JSONB, p_ficha JSONB DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_id UUID;
  v_chave TEXT := public.duvida_chave(coalesce(p_doc_type, '') || ' ' || p_pergunta);
  v_ficha JSONB := CASE WHEN jsonb_typeof(p_ficha) = 'object' THEN p_ficha END;
BEGIN
  INSERT INTO public.resolucoes_conversa (chave, pergunta, conversa, resposta, passos, doc_type, codigos,
                                          source_ids, fontes, ficha, status, criado_por, revisado_por, revisado_em)
  VALUES (v_chave, btrim(p_pergunta), coalesce(p_conversa, '[]'::jsonb), btrim(p_resposta), coalesce(p_passos, '[]'::jsonb),
          nullif(lower(btrim(p_doc_type)), ''), coalesce(p_codigos, '{}'), coalesce(p_source_ids, '{}'),
          coalesce(p_fontes, '[]'::jsonb), v_ficha,
          CASE WHEN p_revisor THEN 'aprovada' ELSE 'pendente' END, p_user_id,
          CASE WHEN p_revisor THEN p_user_id END, CASE WHEN p_revisor THEN now() END)
  ON CONFLICT (chave) DO UPDATE SET
    resposta = EXCLUDED.resposta, passos = EXCLUDED.passos, conversa = EXCLUDED.conversa,
    source_ids = EXCLUDED.source_ids, fontes = EXCLUDED.fontes, codigos = EXCLUDED.codigos,
    ficha = coalesce(EXCLUDED.ficha, public.resolucoes_conversa.ficha),
    confirmado_em = now(),
    status = CASE WHEN p_revisor THEN 'aprovada'
                  WHEN public.resolucoes_conversa.status = 'obsoleta' THEN 'pendente'
                  ELSE public.resolucoes_conversa.status END,
    revisado_por = CASE WHEN p_revisor THEN p_user_id ELSE public.resolucoes_conversa.revisado_por END,
    revisado_em = CASE WHEN p_revisor THEN now() ELSE public.resolucoes_conversa.revisado_em END
  RETURNING id INTO v_id;
  IF p_user_id IS NOT NULL THEN
    INSERT INTO public.resolucoes_votos (resolucao_id, user_id, resolveu) VALUES (v_id, p_user_id, true)
    ON CONFLICT (resolucao_id, user_id) DO UPDATE SET resolveu = true, created_at = now();
  END IF;
  PERFORM public.recontar_resolucao(v_id);
  RETURN v_id;
END;
$function$;

DROP FUNCTION IF EXISTS public.buscar_resolucoes(TEXT, TEXT, TEXT[], INTEGER);
CREATE FUNCTION public.buscar_resolucoes(p_q TEXT, p_doc_type TEXT DEFAULT NULL, p_codigos TEXT[] DEFAULT '{}', p_limit INTEGER DEFAULT 3)
RETURNS TABLE (id UUID, pergunta TEXT, resposta TEXT, passos JSONB, doc_type TEXT, codigos TEXT[], fontes JSONB,
               status TEXT, votos_sim INTEGER, confirmado_em TIMESTAMPTZ, rank REAL, ficha JSONB)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH q AS (
    SELECT to_tsquery('public.pt_unaccent'::regconfig, string_agg(t, ' | ')) AS tq
    FROM (SELECT DISTINCT lexeme AS t FROM unnest(to_tsvector('public.pt_unaccent'::regconfig, coalesce(p_q, '')))
          LIMIT 12) x
  )
  SELECT r.id, r.pergunta, r.resposta, r.passos, r.doc_type, r.codigos, r.fontes, r.status, r.votos_sim, r.confirmado_em,
         (ts_rank(r.tsv, q.tq) + CASE WHEN r.codigos && coalesce(p_codigos, '{}') THEN 1 ELSE 0 END)::REAL AS rank,
         r.ficha
  FROM public.resolucoes_conversa r, q
  WHERE (r.status = 'aprovada' OR (r.status = 'pendente' AND r.votos_sim >= 2 AND r.votos_nao = 0))
    AND r.confirmado_em > now() - interval '365 days'
    AND (p_doc_type IS NULL OR r.doc_type IS NULL OR r.doc_type = p_doc_type)
    AND (r.codigos && coalesce(p_codigos, '{}') OR (q.tq IS NOT NULL AND r.tsv @@ q.tq))
    AND NOT EXISTS (
      SELECT 1 FROM unnest(r.source_ids) s(sid)
      LEFT JOIN public.legal_sources l ON l.id = s.sid
      WHERE l.id IS NULL OR NOT l.vigente OR l.revogado_por_source_id IS NOT NULL
    )
  ORDER BY rank DESC, r.confirmado_em DESC
  LIMIT greatest(1, least(p_limit, 5));
$function$;

REVOKE ALL ON FUNCTION public.registrar_resolucao(UUID, BOOLEAN, TEXT, JSONB, TEXT, JSONB, TEXT, TEXT[], UUID[], JSONB, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.buscar_resolucoes(TEXT, TEXT, TEXT[], INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_resolucao(UUID, BOOLEAN, TEXT, JSONB, TEXT, JSONB, TEXT, TEXT[], UUID[], JSONB, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.buscar_resolucoes(TEXT, TEXT, TEXT[], INTEGER) TO service_role;
