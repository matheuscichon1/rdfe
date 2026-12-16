-- ============================================================================
-- 026: resoluções aprendidas nas conversas do chat.
--
-- Quando alguém marca "Isso ajudou? Sim" numa resposta do chat, a conversa
-- (problema, perguntas de seguimento e a resposta que resolveu) vira uma
-- resolução. Na próxima pergunta parecida, o chat usa essa resolução como
-- material, desde que ela ainda valha:
--
--   * aprovada por revisor/admin, ou confirmada por 2+ pessoas sem nenhum "Não";
--   * nenhuma norma citada foi revogada (legal_sources.vigente = false) nem
--     apagada desde então;
--   * tem menos de 365 dias desde a última confirmação.
--
-- "Não ajudou" numa resposta que usou uma resolução tira o voto dela; um
-- revisor pode marcar a resolução como obsoleta no Painel.
-- Nada aqui apaga dados existentes.
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.resolucoes_conversa (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chave TEXT NOT NULL UNIQUE,
  pergunta TEXT NOT NULL CHECK (length(pergunta) BETWEEN 2 AND 2000),
  conversa JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(conversa) = 'array'),
  resposta TEXT NOT NULL CHECK (length(resposta) BETWEEN 20 AND 6000),
  passos JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(passos) = 'array'),
  doc_type TEXT NULL CHECK (doc_type IS NULL OR doc_type IN ('nfe','nfce','cte','cteos','mdfe','nfse','bpe','gtve')),
  codigos TEXT[] NOT NULL DEFAULT '{}',
  source_ids UUID[] NOT NULL DEFAULT '{}',
  fontes JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(fontes) = 'array'),
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'aprovada', 'obsoleta')),
  votos_sim INTEGER NOT NULL DEFAULT 0,
  votos_nao INTEGER NOT NULL DEFAULT 0,
  usos INTEGER NOT NULL DEFAULT 0,
  criado_por UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  revisado_por UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  revisado_em TIMESTAMPTZ NULL,
  motivo TEXT NOT NULL DEFAULT '',
  confirmado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  tsv TSVECTOR GENERATED ALWAYS AS (
    -- Os códigos já aparecem na pergunta e casam pela coluna codigos (&&);
    -- array_to_string não é IMMUTABLE e não pode entrar numa coluna gerada.
    setweight(to_tsvector('public.pt_unaccent'::regconfig, pergunta), 'A') ||
    setweight(to_tsvector('public.pt_unaccent'::regconfig, resposta), 'C')
  ) STORED
);
CREATE INDEX IF NOT EXISTS idx_resolucoes_tsv ON public.resolucoes_conversa USING GIN (tsv);
CREATE INDEX IF NOT EXISTS idx_resolucoes_codigos ON public.resolucoes_conversa USING GIN (codigos);
CREATE INDEX IF NOT EXISTS idx_resolucoes_status ON public.resolucoes_conversa (status, confirmado_em DESC);

-- Um voto por pessoa e resolução: "Sim" repetido não infla a contagem.
CREATE TABLE IF NOT EXISTS public.resolucoes_votos (
  resolucao_id UUID NOT NULL REFERENCES public.resolucoes_conversa(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  resolveu BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (resolucao_id, user_id)
);

ALTER TABLE public.resolucoes_conversa ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resolucoes_votos ENABLE ROW LEVEL SECURITY;
-- Só a equipe (revisor/admin) lê e revisa pelo Painel; o chat usa a service role.
DROP POLICY IF EXISTS resolucoes_equipe_le ON public.resolucoes_conversa;
CREATE POLICY resolucoes_equipe_le ON public.resolucoes_conversa
  FOR SELECT USING (public.is_reviewer_or_admin());
DROP POLICY IF EXISTS resolucoes_equipe_revisa ON public.resolucoes_conversa;
CREATE POLICY resolucoes_equipe_revisa ON public.resolucoes_conversa
  FOR UPDATE USING (public.is_reviewer_or_admin()) WITH CHECK (public.is_reviewer_or_admin());
REVOKE INSERT, DELETE ON public.resolucoes_conversa FROM anon, authenticated;
REVOKE ALL ON public.resolucoes_votos FROM anon, authenticated;

-- Recalcula os votos e o status depois de cada voto. Aprovada por revisor
-- continua aprovada até um "Não"; aí volta para a fila (pendente).
CREATE OR REPLACE FUNCTION public.recontar_resolucao(p_id UUID)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.resolucoes_conversa r SET
    votos_sim = v.sim, votos_nao = v.nao,
    status = CASE WHEN r.status = 'aprovada' AND v.nao > 0 THEN 'pendente' ELSE r.status END
  FROM (SELECT count(*) FILTER (WHERE resolveu) AS sim, count(*) FILTER (WHERE NOT resolveu) AS nao
        FROM public.resolucoes_votos WHERE resolucao_id = p_id) v
  WHERE r.id = p_id;
$$;

-- "Sim" no chat: cria a resolução (ou soma o voto na que já existe com a
-- mesma pergunta e documento). Revisor/admin aprova na hora.
CREATE OR REPLACE FUNCTION public.registrar_resolucao(
  p_user_id UUID,
  p_revisor BOOLEAN,
  p_pergunta TEXT,
  p_conversa JSONB,
  p_resposta TEXT,
  p_passos JSONB,
  p_doc_type TEXT,
  p_codigos TEXT[],
  p_source_ids UUID[],
  p_fontes JSONB
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_id UUID;
  v_chave TEXT := public.duvida_chave(coalesce(p_doc_type, '') || ' ' || p_pergunta);
BEGIN
  INSERT INTO public.resolucoes_conversa (chave, pergunta, conversa, resposta, passos, doc_type, codigos,
                                          source_ids, fontes, status, criado_por, revisado_por, revisado_em)
  VALUES (v_chave, btrim(p_pergunta), coalesce(p_conversa, '[]'::jsonb), btrim(p_resposta), coalesce(p_passos, '[]'::jsonb),
          nullif(lower(btrim(p_doc_type)), ''), coalesce(p_codigos, '{}'), coalesce(p_source_ids, '{}'),
          coalesce(p_fontes, '[]'::jsonb),
          CASE WHEN p_revisor THEN 'aprovada' ELSE 'pendente' END, p_user_id,
          CASE WHEN p_revisor THEN p_user_id END, CASE WHEN p_revisor THEN now() END)
  ON CONFLICT (chave) DO UPDATE SET
    -- A resposta mais nova que resolveu substitui a anterior.
    resposta = EXCLUDED.resposta, passos = EXCLUDED.passos, conversa = EXCLUDED.conversa,
    source_ids = EXCLUDED.source_ids, fontes = EXCLUDED.fontes, codigos = EXCLUDED.codigos,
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
$$;

-- "Não" numa resposta que usou resoluções: o voto vai para cada uma delas.
CREATE OR REPLACE FUNCTION public.desaprovar_resolucoes(p_user_id UUID, p_ids UUID[])
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_id UUID;
  n INTEGER := 0;
BEGIN
  IF p_user_id IS NULL THEN RETURN 0; END IF;
  FOREACH v_id IN ARRAY coalesce(p_ids, '{}') LOOP
    INSERT INTO public.resolucoes_votos (resolucao_id, user_id, resolveu)
    SELECT v_id, p_user_id, false WHERE EXISTS (SELECT 1 FROM public.resolucoes_conversa WHERE id = v_id)
    ON CONFLICT (resolucao_id, user_id) DO UPDATE SET resolveu = false, created_at = now();
    IF FOUND THEN PERFORM public.recontar_resolucao(v_id); n := n + 1; END IF;
  END LOOP;
  RETURN n;
END;
$$;

-- Busca do chat: só resoluções que ainda valem (ver o cabeçalho).
CREATE OR REPLACE FUNCTION public.buscar_resolucoes(p_q TEXT, p_doc_type TEXT DEFAULT NULL, p_codigos TEXT[] DEFAULT '{}', p_limit INTEGER DEFAULT 3)
RETURNS TABLE (id UUID, pergunta TEXT, resposta TEXT, passos JSONB, doc_type TEXT, codigos TEXT[], fontes JSONB,
               status TEXT, votos_sim INTEGER, confirmado_em TIMESTAMPTZ, rank REAL)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH q AS (
    SELECT to_tsquery('public.pt_unaccent'::regconfig, string_agg(t, ' | ')) AS tq
    FROM (SELECT DISTINCT lexeme AS t FROM unnest(to_tsvector('public.pt_unaccent'::regconfig, coalesce(p_q, '')))
          LIMIT 12) x
  )
  SELECT r.id, r.pergunta, r.resposta, r.passos, r.doc_type, r.codigos, r.fontes, r.status, r.votos_sim, r.confirmado_em,
         (ts_rank(r.tsv, q.tq) + CASE WHEN r.codigos && coalesce(p_codigos, '{}') THEN 1 ELSE 0 END)::REAL AS rank
  FROM public.resolucoes_conversa r, q
  WHERE (r.status = 'aprovada' OR (r.status = 'pendente' AND r.votos_sim >= 2 AND r.votos_nao = 0))
    AND r.confirmado_em > now() - interval '365 days'
    AND (p_doc_type IS NULL OR r.doc_type IS NULL OR r.doc_type = p_doc_type)
    AND (r.codigos && coalesce(p_codigos, '{}') OR (q.tq IS NOT NULL AND r.tsv @@ q.tq))
    -- Ainda aplicável: toda norma citada existe e continua vigente.
    AND NOT EXISTS (
      SELECT 1 FROM unnest(r.source_ids) s(sid)
      LEFT JOIN public.legal_sources l ON l.id = s.sid
      WHERE l.id IS NULL OR NOT l.vigente OR l.revogado_por_source_id IS NOT NULL
    )
  ORDER BY rank DESC, r.confirmado_em DESC
  LIMIT greatest(1, least(p_limit, 5));
$$;

CREATE OR REPLACE FUNCTION public.contar_uso_resolucoes(p_ids UUID[])
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.resolucoes_conversa SET usos = usos + 1 WHERE id = ANY (coalesce(p_ids, '{}'));
$$;

REVOKE ALL ON FUNCTION public.recontar_resolucao(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.registrar_resolucao(UUID, BOOLEAN, TEXT, JSONB, TEXT, JSONB, TEXT, TEXT[], UUID[], JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.desaprovar_resolucoes(UUID, UUID[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.buscar_resolucoes(TEXT, TEXT, TEXT[], INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.contar_uso_resolucoes(UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_resolucao(UUID, BOOLEAN, TEXT, JSONB, TEXT, JSONB, TEXT, TEXT[], UUID[], JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.desaprovar_resolucoes(UUID, UUID[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.buscar_resolucoes(TEXT, TEXT, TEXT[], INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.contar_uso_resolucoes(UUID[]) TO service_role;
