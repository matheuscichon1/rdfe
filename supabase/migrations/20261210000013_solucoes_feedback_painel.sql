-- ============================================================================
-- Conhecimento que cresce com o uso
--   * solucoes: o que um analista fez para resolver uma rejeição.
--   * feedback_diagnostico: "Isso resolveu?" (sobre o diagnóstico ou sobre uma
--     solução registrada). Alimenta o ranking das soluções e o painel.
--   * painel_gerencial(): números do período para revisor/admin.
-- Nada aqui é público: só usuários logados leem e escrevem.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.solucoes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo_rejeicao TEXT NOT NULL CHECK (codigo_rejeicao ~ '^[0-9]{3,4}$'),
  doc_type TEXT CHECK (doc_type IS NULL OR doc_type ~ '^[a-z]{2,8}$'),
  texto TEXT NOT NULL CHECK (length(btrim(texto)) BETWEEN 10 AND 2000),
  criado_por UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_solucoes_codigo ON public.solucoes (codigo_rejeicao, doc_type);

ALTER TABLE public.solucoes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS solucoes_select_auth ON public.solucoes;
CREATE POLICY solucoes_select_auth ON public.solucoes
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS solucoes_insert_own ON public.solucoes;
CREATE POLICY solucoes_insert_own ON public.solucoes
  FOR INSERT TO authenticated WITH CHECK (criado_por = auth.uid());

DROP POLICY IF EXISTS solucoes_delete_own_or_admin ON public.solucoes;
CREATE POLICY solucoes_delete_own_or_admin ON public.solucoes
  FOR DELETE TO authenticated USING (criado_por = auth.uid() OR public.is_admin());

CREATE TABLE IF NOT EXISTS public.feedback_diagnostico (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  consulta_id UUID REFERENCES public.consultas(id) ON DELETE SET NULL,
  solucao_id UUID REFERENCES public.solucoes(id) ON DELETE CASCADE,
  codigo_rejeicao TEXT NOT NULL CHECK (codigo_rejeicao ~ '^[0-9]{3,4}$'),
  doc_type TEXT CHECK (doc_type IS NULL OR doc_type ~ '^[a-z]{2,8}$'),
  resolveu BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Um voto por pessoa por solução, e um "Isso resolveu?" por consulta.
CREATE UNIQUE INDEX IF NOT EXISTS uq_feedback_solucao
  ON public.feedback_diagnostico (user_id, solucao_id) WHERE solucao_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_feedback_consulta
  ON public.feedback_diagnostico (user_id, consulta_id) WHERE solucao_id IS NULL AND consulta_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_feedback_created ON public.feedback_diagnostico (created_at);

ALTER TABLE public.feedback_diagnostico ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS feedback_select_own ON public.feedback_diagnostico;
CREATE POLICY feedback_select_own ON public.feedback_diagnostico
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- A consulta citada tem de ser do próprio usuário.
DROP POLICY IF EXISTS feedback_insert_own ON public.feedback_diagnostico;
CREATE POLICY feedback_insert_own ON public.feedback_diagnostico
  FOR INSERT TO authenticated WITH CHECK (
    user_id = auth.uid()
    AND (consulta_id IS NULL OR EXISTS (
      SELECT 1 FROM public.consultas c WHERE c.id = consulta_id AND c.user_id = auth.uid()))
  );

DROP POLICY IF EXISTS feedback_delete_own ON public.feedback_diagnostico;
CREATE POLICY feedback_delete_own ON public.feedback_diagnostico
  FOR DELETE TO authenticated USING (user_id = auth.uid());

-- Grava (ou troca) o voto. SECURITY INVOKER: as políticas acima valem.
CREATE OR REPLACE FUNCTION public.registrar_feedback(
  p_codigo TEXT,
  p_doc_type TEXT,
  p_resolveu BOOLEAN,
  p_consulta UUID DEFAULT NULL,
  p_solucao UUID DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Entre para registrar se resolveu.' USING ERRCODE = '42501';
  END IF;
  IF p_solucao IS NOT NULL THEN
    DELETE FROM public.feedback_diagnostico WHERE user_id = auth.uid() AND solucao_id = p_solucao;
  ELSIF p_consulta IS NOT NULL THEN
    DELETE FROM public.feedback_diagnostico
      WHERE user_id = auth.uid() AND consulta_id = p_consulta AND solucao_id IS NULL;
  END IF;
  INSERT INTO public.feedback_diagnostico (consulta_id, solucao_id, codigo_rejeicao, doc_type, resolveu)
  VALUES (p_consulta, p_solucao, p_codigo, NULLIF(p_doc_type, ''), p_resolveu)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- Soluções de um código, com as contagens de todos os votos. SECURITY DEFINER
-- para somar votos de outras pessoas; devolve só números, nunca quem votou.
CREATE OR REPLACE FUNCTION public.solucoes_para(p_codigo TEXT, p_doc_type TEXT DEFAULT NULL)
RETURNS TABLE (
  id UUID,
  texto TEXT,
  doc_type TEXT,
  confirmacoes INT,
  negativas INT,
  meu_voto BOOLEAN,
  minha BOOLEAN,
  created_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.id, s.texto, s.doc_type,
         count(f.id) FILTER (WHERE f.resolveu)::INT,
         count(f.id) FILTER (WHERE NOT f.resolveu)::INT,
         bool_or(f.resolveu) FILTER (WHERE f.user_id = auth.uid()),
         s.criado_por = auth.uid(),
         s.created_at
  FROM public.solucoes s
  LEFT JOIN public.feedback_diagnostico f ON f.solucao_id = s.id
  WHERE auth.uid() IS NOT NULL
    AND s.codigo_rejeicao = p_codigo
    AND (p_doc_type IS NULL OR p_doc_type = '' OR s.doc_type IS NULL OR s.doc_type = p_doc_type)
  GROUP BY s.id
  ORDER BY count(f.id) FILTER (WHERE f.resolveu) - count(f.id) FILTER (WHERE NOT f.resolveu) DESC, s.created_at DESC
  LIMIT 10;
$$;

-- Painel gerencial: só revisor/admin. Os códigos vêm do histórico de consultas
-- (resumo.codigos_todos; nas consultas antigas, resumo.codigos).
CREATE OR REPLACE FUNCTION public.painel_gerencial(p_dias INT DEFAULT 30)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_desde TIMESTAMPTZ;
  v JSONB;
BEGIN
  IF NOT public.is_reviewer_or_admin() THEN
    RAISE EXCEPTION 'Painel disponível só para revisor ou admin.' USING ERRCODE = '42501';
  END IF;
  v_desde := now() - make_interval(days => greatest(1, least(coalesce(p_dias, 30), 365)));

  WITH cons AS (
    SELECT * FROM public.consultas WHERE created_at >= v_desde
  ),
  cods AS (
    SELECT c.id AS consulta_id, c.doc_type, cod
    FROM cons c,
         LATERAL jsonb_array_elements_text(
           CASE
             WHEN jsonb_typeof(c.resumo->'codigos_todos') = 'array' THEN c.resumo->'codigos_todos'
             WHEN jsonb_typeof(c.resumo->'codigos') = 'array' THEN c.resumo->'codigos'
             ELSE '[]'::jsonb
           END) AS cod
    WHERE c.modo = 'validar' AND cod ~ '^[0-9]{3,4}$'
  ),
  top AS (
    SELECT cod,
           count(*)::INT AS consultas,
           EXISTS (SELECT 1 FROM public.rejection_code_catalog r WHERE r.codigo_rejeicao = cod AND r.vigente) AS tem_regra,
           (SELECT count(*)::INT FROM public.solucoes s WHERE s.codigo_rejeicao = cod) AS solucoes
    FROM cods GROUP BY cod
  ),
  fb AS (
    SELECT f.*, c.created_at AS consulta_em
    FROM public.feedback_diagnostico f
    LEFT JOIN public.consultas c ON c.id = f.consulta_id
    WHERE f.created_at >= v_desde
  )
  SELECT jsonb_build_object(
    'dias', extract(day FROM now() - v_desde)::INT,
    'consultas', (SELECT count(*) FROM cons),
    'validacoes', (SELECT count(*) FROM cons WHERE modo = 'validar'),
    'perguntas', (SELECT count(*) FROM cons WHERE modo = 'perguntar'),
    'perguntas_sem_base', (SELECT count(*) FROM cons WHERE modo = 'perguntar' AND resumo->>'cobertura' = 'nada'),
    'usuarios', (SELECT count(DISTINCT user_id) FROM cons),
    'top_rejeicoes', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.consultas DESC, t.cod) FROM (SELECT * FROM top ORDER BY consultas DESC, cod LIMIT 10) t), '[]'::jsonb),
    'lacunas', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.consultas DESC, t.cod) FROM (SELECT * FROM top WHERE NOT tem_regra ORDER BY consultas DESC, cod LIMIT 10) t), '[]'::jsonb),
    -- "Isso resolveu?" sobre o diagnóstico (votos em soluções ficam de fora);
    -- o tempo até resolver usa qualquer "resolveu" ligado a uma consulta.
    'feedback', jsonb_build_object(
      'total', (SELECT count(*) FROM fb WHERE solucao_id IS NULL),
      'resolveu', (SELECT count(*) FROM fb WHERE solucao_id IS NULL AND resolveu),
      'nao_resolveu', (SELECT count(*) FROM fb WHERE solucao_id IS NULL AND NOT resolveu),
      'mediana_minutos', (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM created_at - consulta_em) / 60)::numeric, 1)
                          FROM fb WHERE resolveu AND consulta_em IS NOT NULL AND created_at >= consulta_em)
    ),
    'solucoes', jsonb_build_object(
      'total', (SELECT count(*) FROM public.solucoes),
      'novas', (SELECT count(*) FROM public.solucoes WHERE created_at >= v_desde)
    )
  ) INTO v;
  RETURN v;
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_feedback(TEXT, TEXT, BOOLEAN, UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.solucoes_para(TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.painel_gerencial(INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_feedback(TEXT, TEXT, BOOLEAN, UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.solucoes_para(TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.painel_gerencial(INT) TO authenticated;
