-- Qualidade do chat e mapeamento de telas aprendido nas conversas.
--  1. contar_uso aceita os eventos do chat (respostas, triagem, sem base,
--     limite de turnos, Sim e Não), contados por dia em uso_diario.
--  2. metricas_chat(): números por semana e as perguntas de triagem que
--     mais se repetem, para revisores e admins.
--  3. resolucoes_conversa.tela: a tela do CAVOK que o cliente informou.
--  4. Sugestões de mapeamento (código + documento -> tela) tiradas das
--     resoluções; o revisor aprova ou descarta. Aprovada, a tela passa a
--     valer direto para o código, sem perguntar ao cliente.

CREATE OR REPLACE FUNCTION public.contar_uso(p_tipo TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
BEGIN
  IF p_tipo NOT IN ('validar_rejeicao', 'validar_documento', 'validar_xml', 'retorno_sefaz', 'lote',
                    'perguntar', 'buscar_web', 'cadastro', 'conserto', 'notas_tecnicas', 'reforma',
                    'pre_validar', 'correcao',
                    'chat_resposta', 'chat_triagem', 'chat_sem_base', 'chat_limite', 'chat_sim', 'chat_nao') THEN
    RETURN;
  END IF;
  INSERT INTO public.uso_diario AS u (dia, tipo, n) VALUES (current_date, p_tipo, 1)
  ON CONFLICT (dia, tipo) DO UPDATE SET n = u.n + 1 WHERE u.n < 100000;
END;
$$;
REVOKE ALL ON FUNCTION public.contar_uso(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.contar_uso(TEXT) TO anon, authenticated, service_role;

ALTER TABLE public.resolucoes_conversa ADD COLUMN IF NOT EXISTS tela TEXT
  CHECK (tela IS NULL OR length(tela) BETWEEN 2 AND 120);

CREATE TABLE IF NOT EXISTS public.mapeamentos_tela (
  codigo TEXT NOT NULL CHECK (codigo ~ '^[0-9]{3,4}$'),
  doc_type TEXT NOT NULL CHECK (doc_type ~ '^[a-z]{2,8}$'),
  tela TEXT NOT NULL CHECK (length(tela) BETWEEN 2 AND 120),
  status TEXT NOT NULL CHECK (status IN ('aprovado', 'descartado')),
  revisado_por UUID,
  revisado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (codigo, doc_type, tela)
);
ALTER TABLE public.mapeamentos_tela ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mapeamentos_tela_select_reviewer ON public.mapeamentos_tela;
CREATE POLICY mapeamentos_tela_select_reviewer ON public.mapeamentos_tela
  FOR SELECT TO authenticated USING (public.is_reviewer_or_admin());
REVOKE ALL ON public.mapeamentos_tela FROM anon;
GRANT SELECT ON public.mapeamentos_tela TO authenticated;

-- Pares código + documento + tela vindos de resoluções ainda válidas, sem
-- revisão. Só revisores e admins.
CREATE OR REPLACE FUNCTION public.sugestoes_mapeamento()
RETURNS TABLE (codigo TEXT, doc_type TEXT, tela TEXT, resolucoes BIGINT, ultima TIMESTAMPTZ, exemplo TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_reviewer_or_admin() THEN RAISE EXCEPTION 'acesso negado' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT c.codigo, r.doc_type, r.tela, count(*), max(r.confirmado_em), (array_agg(r.pergunta ORDER BY r.confirmado_em DESC))[1]
  FROM public.resolucoes_conversa r
  CROSS JOIN LATERAL unnest(r.codigos) AS c(codigo)
  WHERE r.tela IS NOT NULL AND r.doc_type IS NOT NULL AND r.status <> 'obsoleta'
    AND NOT EXISTS (SELECT 1 FROM public.mapeamentos_tela m
                    WHERE m.codigo = c.codigo AND m.doc_type = r.doc_type AND m.tela = r.tela)
  GROUP BY c.codigo, r.doc_type, r.tela
  ORDER BY count(*) DESC, max(r.confirmado_em) DESC
  LIMIT 50;
END;
$$;

CREATE OR REPLACE FUNCTION public.revisar_mapeamento(p_codigo TEXT, p_doc_type TEXT, p_tela TEXT, p_status TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_reviewer_or_admin() THEN RAISE EXCEPTION 'acesso negado' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.mapeamentos_tela (codigo, doc_type, tela, status, revisado_por, revisado_em)
  VALUES (btrim(p_codigo), lower(btrim(p_doc_type)), btrim(p_tela), p_status, auth.uid(), now())
  ON CONFLICT (codigo, doc_type, tela) DO UPDATE
    SET status = EXCLUDED.status, revisado_por = EXCLUDED.revisado_por, revisado_em = now();
END;
$$;

-- Tela aprovada para um dos códigos (a api-v1 usa no lugar de perguntar).
CREATE OR REPLACE FUNCTION public.tela_mapeada(p_codigos TEXT[], p_doc_type TEXT)
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.tela FROM public.mapeamentos_tela m
  WHERE m.status = 'aprovado' AND m.doc_type = lower(p_doc_type) AND m.codigo = ANY (p_codigos)
  ORDER BY m.revisado_em DESC LIMIT 1;
$$;

-- Números do chat por semana (segunda a domingo) e as perguntas de
-- triagem mais repetidas no período.
CREATE OR REPLACE FUNCTION public.metricas_chat(p_semanas INT DEFAULT 8)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_desde DATE := date_trunc('week', current_date)::date - (greatest(1, least(p_semanas, 26)) - 1) * 7;
BEGIN
  IF NOT public.is_reviewer_or_admin() THEN RAISE EXCEPTION 'acesso negado' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'semanas', coalesce((
      SELECT jsonb_agg(jsonb_build_object('semana', s.semana) || s.tipos ORDER BY s.semana DESC)
      FROM (
        SELECT x.semana, jsonb_object_agg(x.tipo, x.n) AS tipos
        FROM (SELECT date_trunc('week', dia)::date AS semana, tipo, sum(n)::int AS n
              FROM public.uso_diario
              WHERE dia >= v_desde AND tipo LIKE 'chat\_%'
              GROUP BY 1, 2) x
        GROUP BY x.semana
      ) s), '[]'::jsonb),
    'triagens', coalesce((
      SELECT jsonb_agg(jsonb_build_object('pergunta', t.p, 'vezes', t.n) ORDER BY t.n DESC)
      FROM (
        SELECT coalesce(resposta->'suporte'->>'pergunta_triagem', resposta->>'pergunta_triagem') AS p, count(*) AS n
        FROM public.ia_respostas
        WHERE created_at >= v_desde
          AND coalesce(resposta->'suporte'->>'cenario', resposta->>'cenario') = 'triagem'
        GROUP BY 1 HAVING coalesce(resposta->'suporte'->>'pergunta_triagem', resposta->>'pergunta_triagem') <> ''
        ORDER BY 2 DESC LIMIT 8
      ) t), '[]'::jsonb),
    'resolucoes', (SELECT jsonb_build_object(
        'aprovadas', count(*) FILTER (WHERE status = 'aprovada'),
        'pendentes', count(*) FILTER (WHERE status = 'pendente'),
        'obsoletas', count(*) FILTER (WHERE status = 'obsoleta'),
        'usos', coalesce(sum(usos), 0))
      FROM public.resolucoes_conversa)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sugestoes_mapeamento() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revisar_mapeamento(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.metricas_chat(INT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tela_mapeada(TEXT[], TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sugestoes_mapeamento() TO authenticated;
GRANT EXECUTE ON FUNCTION public.revisar_mapeamento(TEXT, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.metricas_chat(INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.tela_mapeada(TEXT[], TEXT) TO service_role;
