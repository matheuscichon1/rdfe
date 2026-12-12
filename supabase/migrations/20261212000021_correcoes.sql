-- Registro das correções de documentos (quem corrigiu o quê e quando).
-- Cada analista grava e vê o seu; admin vê todos e o resumo no Painel.
CREATE TABLE IF NOT EXISTS public.correcoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  doc_numero text CHECK (char_length(doc_numero) <= 20),
  chave text CHECK (chave IS NULL OR chave ~ '^[0-9A-Z]{44}$'),
  acao text NOT NULL CHECK (char_length(acao) BETWEEN 1 AND 80),
  detalhe text CHECK (char_length(detalhe) <= 4000)
);
CREATE INDEX IF NOT EXISTS idx_correcoes_user_created ON public.correcoes (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_correcoes_chave ON public.correcoes (chave);
ALTER TABLE public.correcoes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS correcoes_insert_own ON public.correcoes;
CREATE POLICY correcoes_insert_own ON public.correcoes FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS correcoes_select_own_or_admin ON public.correcoes;
CREATE POLICY correcoes_select_own_or_admin ON public.correcoes FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.is_admin());
-- Sem UPDATE nem DELETE: o registro é um rastro.
REVOKE ALL ON public.correcoes FROM anon;
GRANT SELECT, INSERT ON public.correcoes TO authenticated;

-- Resumo para o Painel (só admin).
CREATE OR REPLACE FUNCTION public.painel_correcoes(p_dias integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_desde timestamptz := now() - make_interval(days => greatest(1, least(p_dias, 365)));
  v jsonb;
BEGIN
  IF NOT public.is_admin() AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Somente admin' USING ERRCODE = '42501';
  END IF;
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM correcoes WHERE created_at >= v_desde),
    'por_acao', coalesce((SELECT jsonb_object_agg(acao, n) FROM (SELECT acao, count(*) n FROM correcoes WHERE created_at >= v_desde GROUP BY acao) a), '{}'::jsonb),
    'por_analista', coalesce((SELECT jsonb_agg(jsonb_build_object('email', u.email, 'n', x.n) ORDER BY x.n DESC)
       FROM (SELECT user_id, count(*) n FROM correcoes WHERE created_at >= v_desde GROUP BY user_id) x
       JOIN auth.users u ON u.id = x.user_id), '[]'::jsonb),
    'notas', (SELECT count(DISTINCT chave) FROM correcoes WHERE created_at >= v_desde AND chave IS NOT NULL),
    -- Da primeira ação numa nota até o XML corrigido ser baixado.
    'minutos_ate_corrigir', (SELECT round(avg(extract(epoch FROM (fim - ini)) / 60)::numeric, 1) FROM (
       SELECT chave, min(created_at) ini, min(created_at) FILTER (WHERE acao = 'XML corrigido baixado') fim
       FROM correcoes WHERE created_at >= v_desde AND chave IS NOT NULL GROUP BY chave) t WHERE fim IS NOT NULL)
  ) INTO v;
  RETURN v;
END $$;
REVOKE EXECUTE ON FUNCTION public.painel_correcoes(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.painel_correcoes(integer) TO authenticated;

-- Novos tipos de uso: pré-validação pelo CAVOK e painel de correção.
CREATE OR REPLACE FUNCTION public.contar_uso(p_tipo TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
BEGIN
  IF p_tipo NOT IN ('validar_rejeicao', 'validar_documento', 'validar_xml', 'retorno_sefaz', 'lote',
                    'perguntar', 'buscar_web', 'cadastro', 'conserto', 'notas_tecnicas', 'reforma',
                    'pre_validar', 'correcao') THEN
    RETURN;
  END IF;
  INSERT INTO public.uso_diario AS u (dia, tipo, n) VALUES (current_date, p_tipo, 1)
  ON CONFLICT (dia, tipo) DO UPDATE SET n = u.n + 1 WHERE u.n < 100000;
END;
$$;
REVOKE ALL ON FUNCTION public.contar_uso(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.contar_uso(TEXT) TO anon, authenticated, service_role;
