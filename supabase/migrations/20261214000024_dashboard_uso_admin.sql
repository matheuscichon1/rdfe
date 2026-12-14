-- ============================================================================
-- 024: dashboard de uso (só admin).
--
--   * presenca_usuarios      — última vez que cada pessoa logada esteve com o
--                              KMM Sys aberto (batida a cada minuto, docs/presenca.js).
--   * registrar_presenca()   — grava a batida da própria pessoa (auth.uid()).
--   * dashboard_uso(p_dias)  — quem mais usa, erros mais comuns, erros
--                              pendentes e quem está online. Exige admin.
-- A tabela não tem política: ninguém lê nem escreve direto pela API, só pelas
-- duas funções. Nada aqui apaga dados existentes.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.presenca_usuarios (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  visto_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  pagina TEXT CHECK (pagina IS NULL OR pagina ~ '^[a-z_]{1,20}$')
);
CREATE INDEX IF NOT EXISTS idx_presenca_visto ON public.presenca_usuarios (visto_em DESC);
ALTER TABLE public.presenca_usuarios ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.registrar_presenca(p_pagina TEXT DEFAULT NULL)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Entre para registrar presença.' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.presenca_usuarios (user_id, visto_em, pagina)
  VALUES (auth.uid(), now(), CASE WHEN p_pagina ~ '^[a-z_]{1,20}$' THEN p_pagina END)
  ON CONFLICT (user_id) DO UPDATE SET visto_em = excluded.visto_em, pagina = excluded.pagina;
END;
$$;

CREATE OR REPLACE FUNCTION public.dashboard_uso(p_dias INT DEFAULT 30)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_desde TIMESTAMPTZ;
  v_online TIMESTAMPTZ := now() - interval '5 minutes';
  v JSONB;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Dashboard disponível só para admin.' USING ERRCODE = '42501';
  END IF;
  v_desde := now() - make_interval(days => greatest(1, least(coalesce(p_dias, 30), 365)));

  WITH cons AS (
    SELECT id, user_id, modo, created_at, resumo FROM public.consultas WHERE created_at >= v_desde
  ),
  -- Cada código de rejeição citado numa validação do período.
  cods AS (
    SELECT DISTINCT c.id AS consulta_id, c.user_id, c.created_at, cod
    FROM cons c,
         LATERAL jsonb_array_elements_text(
           CASE
             WHEN jsonb_typeof(c.resumo->'codigos_todos') = 'array' THEN c.resumo->'codigos_todos'
             WHEN jsonb_typeof(c.resumo->'codigos') = 'array' THEN c.resumo->'codigos'
             ELSE '[]'::jsonb
           END) AS cod
    WHERE c.modo = 'validar' AND cod ~ '^[0-9]{3,4}$'
  ),
  -- A ocorrência fica resolvida quando a mesma pessoa marcou "resolveu" para
  -- o mesmo código depois da consulta (na própria consulta ou numa solução).
  cods_st AS (
    SELECT k.*,
           EXISTS (SELECT 1 FROM public.feedback_diagnostico f
                   WHERE f.user_id = k.user_id AND f.codigo_rejeicao = k.cod
                     AND f.resolveu AND f.created_at >= k.created_at) AS resolvido,
           EXISTS (SELECT 1 FROM public.feedback_diagnostico f
                   WHERE f.user_id = k.user_id AND f.codigo_rejeicao = k.cod
                     AND NOT f.resolveu AND f.created_at >= k.created_at) AS nao_ajudou
    FROM cods k
  ),
  por_cod AS (
    SELECT cod,
           count(*)::INT AS ocorrencias,
           count(DISTINCT user_id)::INT AS usuarios,
           count(*) FILTER (WHERE resolvido)::INT AS resolvidas,
           count(*) FILTER (WHERE NOT resolvido)::INT AS pendentes,
           count(*) FILTER (WHERE NOT resolvido AND nao_ajudou)::INT AS nao_ajudou,
           count(DISTINCT user_id) FILTER (WHERE NOT resolvido)::INT AS usuarios_pendentes,
           max(created_at) AS ultima,
           max(created_at) FILTER (WHERE NOT resolvido) AS ultima_pendente,
           EXISTS (SELECT 1 FROM public.rejection_code_catalog r WHERE r.codigo_rejeicao = cod AND r.vigente) AS tem_regra,
           (SELECT r.mensagem_oficial FROM public.rejection_code_catalog r
             WHERE r.codigo_rejeicao = cod AND r.vigente
             ORDER BY (r.doc_type = 'nfe') DESC, r.created_at DESC LIMIT 1) AS mensagem
    FROM cods_st GROUP BY cod
  ),
  por_usuario AS (
    SELECT user_id,
           count(*)::INT AS consultas,
           count(*) FILTER (WHERE modo = 'validar')::INT AS validacoes,
           count(*) FILTER (WHERE modo = 'perguntar')::INT AS perguntas,
           max(created_at) AS ultima_consulta
    FROM cons GROUP BY user_id
  ),
  online AS (
    SELECT p.user_id, p.visto_em, p.pagina FROM public.presenca_usuarios p WHERE p.visto_em >= v_online
    UNION ALL
    -- Quem consultou nos últimos 5 minutos e ainda não tem batida de presença.
    SELECT c.user_id, max(c.created_at), NULL FROM public.consultas c
    WHERE c.created_at >= v_online
      AND NOT EXISTS (SELECT 1 FROM public.presenca_usuarios p WHERE p.user_id = c.user_id AND p.visto_em >= v_online)
    GROUP BY c.user_id
  )
  SELECT jsonb_build_object(
    'dias', extract(day FROM now() - v_desde)::INT,
    'gerado_em', now(),
    'resumo', jsonb_build_object(
      'usuarios_ativos', (SELECT count(*) FROM por_usuario),
      'usuarios_total', (SELECT count(*) FROM auth.users),
      'consultas', (SELECT count(*) FROM cons),
      'erros', (SELECT count(*) FROM cods),
      'erros_pendentes', (SELECT count(*) FROM cods_st WHERE NOT resolvido),
      'online', (SELECT count(*) FROM online)
    ),
    'top_usuarios', coalesce((
      SELECT jsonb_agg(to_jsonb(t) ORDER BY t.consultas DESC, t.email) FROM (
        SELECT u.email, coalesce(r.role::TEXT, 'leitor') AS papel, pu.consultas, pu.validacoes, pu.perguntas,
               greatest(pu.ultima_consulta, pr.visto_em) AS ultima_atividade
        FROM por_usuario pu
        JOIN auth.users u ON u.id = pu.user_id
        LEFT JOIN public.user_roles r ON r.user_id = pu.user_id
        LEFT JOIN public.presenca_usuarios pr ON pr.user_id = pu.user_id
        ORDER BY pu.consultas DESC, u.email LIMIT 10) t), '[]'::jsonb),
    'erros_comuns', coalesce((
      SELECT jsonb_agg(to_jsonb(t) ORDER BY t.ocorrencias DESC, t.cod) FROM (
        SELECT cod, mensagem, ocorrencias, usuarios, resolvidas, pendentes, tem_regra, ultima
        FROM por_cod ORDER BY ocorrencias DESC, cod LIMIT 10) t), '[]'::jsonb),
    'erros_pendentes', coalesce((
      SELECT jsonb_agg(to_jsonb(t) ORDER BY t.pendentes DESC, t.ultima_pendente DESC) FROM (
        SELECT cod, mensagem, pendentes, usuarios_pendentes AS usuarios, nao_ajudou, tem_regra, ultima_pendente
        FROM por_cod WHERE pendentes > 0 ORDER BY pendentes DESC, ultima_pendente DESC LIMIT 15) t), '[]'::jsonb),
    'online', coalesce((
      SELECT jsonb_agg(to_jsonb(t) ORDER BY t.visto_em DESC) FROM (
        SELECT u.email, coalesce(r.role::TEXT, 'leitor') AS papel, o.visto_em, o.pagina
        FROM online o
        JOIN auth.users u ON u.id = o.user_id
        LEFT JOIN public.user_roles r ON r.user_id = o.user_id
        ORDER BY o.visto_em DESC LIMIT 50) t), '[]'::jsonb)
  ) INTO v;
  RETURN v;
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_presenca(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.dashboard_uso(INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_presenca(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.dashboard_uso(INT) TO authenticated;
