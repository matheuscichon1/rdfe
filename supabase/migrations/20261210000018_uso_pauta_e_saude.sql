-- ============================================================================
-- Migration 018: uso anônimo, pauta do analista e saúde da base
-- ============================================================================
-- uso_diario: quantas vezes cada recurso foi usado por dia, com ou sem login.
--   Guarda só o tipo e a contagem; nunca o texto consultado.
-- pauta_analista(): temas que o analista precisa cobrir, com o mínimo de
--   dúvidas verificadas por tema e quantas já existem.
-- duvidas_para_revisar(): dúvidas de orientação oficial (notícias, páginas de
--   cronograma) gravadas há mais de N dias, para conferir se ainda valem.
-- saude_base(): um resumo da base para o Painel.
-- Só cria tabelas e funções; não altera dados existentes.

CREATE TABLE IF NOT EXISTS public.uso_diario (
  dia DATE NOT NULL DEFAULT current_date,
  tipo TEXT NOT NULL CHECK (tipo ~ '^[a-z_]{3,30}$'),
  n INT NOT NULL DEFAULT 0 CHECK (n >= 0),
  PRIMARY KEY (dia, tipo)
);
ALTER TABLE public.uso_diario ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS uso_diario_select_reviewer ON public.uso_diario;
CREATE POLICY uso_diario_select_reviewer ON public.uso_diario
  FOR SELECT TO authenticated USING (public.is_reviewer_or_admin());
REVOKE ALL ON public.uso_diario FROM anon;
GRANT SELECT ON public.uso_diario TO authenticated;

-- Soma 1 ao contador do dia. Aceita só os tipos da lista; qualquer pessoa pode
-- chamar (o site chama sem login), e um teto diário por tipo evita que um
-- script infle os números sem limite.
CREATE OR REPLACE FUNCTION public.contar_uso(p_tipo TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_tipo NOT IN ('validar_rejeicao', 'validar_documento', 'validar_xml', 'retorno_sefaz', 'lote',
                    'perguntar', 'buscar_web', 'cadastro', 'conserto', 'notas_tecnicas', 'reforma') THEN
    RETURN;
  END IF;
  INSERT INTO public.uso_diario AS u (dia, tipo, n) VALUES (current_date, p_tipo, 1)
  ON CONFLICT (dia, tipo) DO UPDATE SET n = u.n + 1 WHERE u.n < 100000;
END;
$$;
REVOKE ALL ON FUNCTION public.contar_uso(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.contar_uso(TEXT) TO anon, authenticated, service_role;

-- Pauta fixa do analista: temas do dia a dia que a prova e as lacunas mostram
-- fracos. O padrão casa com o tema e com a pergunta, sem acento e caixa.
CREATE OR REPLACE FUNCTION public.pauta_analista()
RETURNS TABLE (tema TEXT, minimo INT, itens INT, faltam INT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH pauta(tema, padrao, minimo, ordem) AS (VALUES
    ('ICMS-ST e MVA', '(substituicao tributaria|icms[- ]?st\M|\mmva\M|antecipacao)', 5, 1),
    ('FCP (Fundo de Combate à Pobreza)', '(\mfcp\M|fundo de combate|fecop|fecoep|\mfem\M|ampara)', 5, 2),
    ('CFOP', '\mcfop\M', 5, 3),
    ('Cancelamento de NF-e', '(cancelament)', 5, 4),
    ('Carta de correção (CC-e)', '(carta de correcao|\mcc-?e\M)', 5, 5),
    ('DIFAL', '(difal|diferencial de aliquota)', 5, 6),
    ('Alíquota interna do ICMS', '(aliquota (interna|modal|do icms)|aliquotas internas)', 5, 7),
    ('Reforma tributária (IBS/CBS)', '(reforma|\mibs\M|\mcbs\M|cclasstrib)', 5, 8)
  )
  SELECT p.tema, p.minimo,
         count(d.id)::INT AS itens,
         greatest(p.minimo - count(d.id), 0)::INT AS faltam
  FROM pauta p
  LEFT JOIN public.duvidas_fiscais d
    ON d.status = 'aprovada'
   AND lower(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(d.tema, '') || ' ' || d.pergunta)) ~ p.padrao
  GROUP BY p.tema, p.minimo, p.ordem
  ORDER BY greatest(p.minimo - count(d.id), 0) DESC, p.ordem;
$$;
REVOKE ALL ON FUNCTION public.pauta_analista() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pauta_analista() TO authenticated, service_role;

-- Dúvidas de orientação oficial (notícias, páginas de cronograma) mudam rápido:
-- as gravadas há mais de p_dias voltam para o analista conferir na fonte.
CREATE OR REPLACE FUNCTION public.duvidas_para_revisar(p_dias INT DEFAULT 60, p_limit INT DEFAULT 20)
RETURNS TABLE (id UUID, pergunta TEXT, tema TEXT, tipo_fonte TEXT, fontes JSONB, gravada TIMESTAMPTZ)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.is_reviewer_or_admin() OR coalesce(auth.role(), '') = 'service_role'
          OR session_user IN ('postgres', 'supabase_admin')) THEN
    RAISE EXCEPTION 'Disponível só para revisor ou admin.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT d.id, d.pergunta, d.tema, d.tipo_fonte, d.fontes, coalesce(d.reviewed_at, d.created_at)
    FROM public.duvidas_fiscais d
    WHERE d.status = 'aprovada'
      AND (d.tipo_fonte = 'orientacao_oficial' OR d.tema ILIKE '%cronograma%')
      AND coalesce(d.reviewed_at, d.created_at) < now() - make_interval(days => greatest(coalesce(p_dias, 60), 1))
    ORDER BY coalesce(d.reviewed_at, d.created_at)
    LIMIT greatest(1, least(coalesce(p_limit, 20), 200));
END;
$$;
REVOKE ALL ON FUNCTION public.duvidas_para_revisar(INT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.duvidas_para_revisar(INT, INT) TO authenticated, service_role;

-- Resumo para o Painel: tamanho da base, cobertura da pauta, frescor do
-- analista e da prova, e o uso dos últimos 30 dias.
CREATE OR REPLACE FUNCTION public.saude_base()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v JSONB;
BEGIN
  IF NOT (public.is_reviewer_or_admin() OR coalesce(auth.role(), '') = 'service_role'
          OR session_user IN ('postgres', 'supabase_admin')) THEN
    RAISE EXCEPTION 'Painel disponível só para revisor ou admin.' USING ERRCODE = '42501';
  END IF;
  SELECT jsonb_build_object(
    'normas', (SELECT jsonb_build_object(
        'vigentes', count(*) FILTER (WHERE vigente),
        'notas_tecnicas', count(*) FILTER (WHERE vigente AND tipo_fonte = 'Notas Técnicas'),
        'outras', count(*) FILTER (WHERE vigente AND tipo_fonte <> 'Notas Técnicas'),
        'pii_pendente', count(*) FILTER (WHERE vigente AND coalesce(pii_review_status, '') = 'pending'),
        'ultima_coleta', max(data_coletada))
      FROM legal_sources),
    'regras_por_documento', (SELECT coalesce(jsonb_object_agg(doc_type, n), '{}'::jsonb)
      FROM (SELECT doc_type, count(*) n FROM rejection_code_catalog WHERE vigente GROUP BY 1) r),
    'duvidas', (SELECT jsonb_build_object(
        'aprovadas', count(*) FILTER (WHERE status = 'aprovada'),
        'pendentes', count(*) FILTER (WHERE status = 'pendente'),
        'por_fonte', coalesce((SELECT jsonb_object_agg(coalesce(tipo_fonte, 'sem tipo'), n)
                               FROM (SELECT tipo_fonte, count(*) n FROM duvidas_fiscais WHERE status = 'aprovada' GROUP BY 1) f), '{}'::jsonb))
      FROM duvidas_fiscais),
    'pauta', (SELECT coalesce(jsonb_agg(to_jsonb(p)), '[]'::jsonb) FROM public.pauta_analista() p),
    'para_revisar', (SELECT count(*) FROM duvidas_fiscais d
      WHERE d.status = 'aprovada' AND (d.tipo_fonte = 'orientacao_oficial' OR d.tema ILIKE '%cronograma%')
        AND coalesce(d.reviewed_at, d.created_at) < now() - interval '60 days'),
    'analista', (SELECT jsonb_build_object('rodadas_7_dias', count(*) FILTER (WHERE inicio > now() - interval '7 days'),
                                           'ultima', max(fim)) FROM analista_rodadas),
    'prova', (SELECT jsonb_build_object('quando', created_at, 'nota', nota, 'modelo', modelo)
      FROM ia_avaliacoes WHERE origem = 'noturna' ORDER BY created_at DESC LIMIT 1),
    'lacunas_abertas', (SELECT count(*) FROM lacunas WHERE status = 'aberta'),
    'uso_30_dias', (SELECT coalesce(jsonb_object_agg(tipo, n), '{}'::jsonb)
      FROM (SELECT tipo, sum(n) n FROM uso_diario WHERE dia > current_date - 30 GROUP BY 1) u),
    'uso_por_dia', (SELECT coalesce(jsonb_agg(jsonb_build_object('dia', dia, 'n', n) ORDER BY dia), '[]'::jsonb)
      FROM (SELECT dia, sum(n) n FROM uso_diario WHERE dia > current_date - 30 GROUP BY 1) u)
  ) INTO v;
  RETURN v;
END;
$$;
REVOKE ALL ON FUNCTION public.saude_base() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.saude_base() TO authenticated, service_role;

-- Resultado da reconferência de uma dúvida antiga pelo analista: se a fonte
-- ainda diz o mesmo, a data de revisão anda e ela sai da lista por p_dias; se
-- mudou ou sumiu, volta para "pendente" (sai do Perguntar até um revisor decidir).
CREATE OR REPLACE FUNCTION public.reconferir_duvida(p_id UUID, p_ainda_vale BOOLEAN)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (coalesce(auth.role(), '') = 'service_role'
          OR session_user IN ('postgres', 'supabase_admin')) THEN
    RAISE EXCEPTION 'Só o analista (service role) reconfere dúvidas.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.duvidas_fiscais
     SET reviewed_at = now(),
         status = CASE WHEN p_ainda_vale THEN status ELSE 'pendente' END
   WHERE id = p_id AND status = 'aprovada';
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.reconferir_duvida(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconferir_duvida(UUID, BOOLEAN) TO service_role;

-- Correção de permissão (016/017): dentro de uma função SECURITY DEFINER,
-- current_user é o dono da função (postgres), e a checagem deixava qualquer
-- usuário logado ler e marcar a fila. session_user é o papel da conexão
-- (authenticator nas chamadas pela API), que só é postgres no acesso direto.
CREATE OR REPLACE FUNCTION public.fila_lacunas(p_limit INT DEFAULT 20)
RETURNS TABLE (chave TEXT, pergunta TEXT, doc_type TEXT, codigo_rejeicao TEXT, sem_base INT,
               nao_resolveu INT, reprovada INT, ultima_falha TEXT, peso INT, status TEXT, nota TEXT,
               primeira TIMESTAMPTZ, ultima TIMESTAMPTZ)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.is_reviewer_or_admin() OR coalesce(auth.role(), '') = 'service_role'
          OR session_user IN ('postgres', 'supabase_admin')) THEN
    RAISE EXCEPTION 'Fila disponível só para revisor ou admin.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT l.chave, l.pergunta, l.doc_type, l.codigo_rejeicao, l.sem_base, l.nao_resolveu, l.reprovada,
           l.ultima_falha,
           (l.sem_base + 2 * l.nao_resolveu + 3 * least(l.reprovada, 3)) AS peso,
           l.status, l.nota, l.primeira, l.ultima
    FROM public.lacunas l
    WHERE l.status = 'aberta'
       OR (l.status = 'sem_fonte' AND coalesce(l.status_em, l.ultima) < now() - interval '14 days')
    ORDER BY (l.sem_base + 2 * l.nao_resolveu + 3 * least(l.reprovada, 3)) DESC, l.ultima DESC
    LIMIT greatest(1, least(coalesce(p_limit, 20), 200));
END;
$$;

CREATE OR REPLACE FUNCTION public.marcar_lacuna(
  p_chave TEXT,
  p_status TEXT,
  p_nota TEXT DEFAULT NULL,
  p_duvida UUID DEFAULT NULL
) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.is_reviewer_or_admin() OR coalesce(auth.role(), '') = 'service_role'
          OR session_user IN ('postgres', 'supabase_admin')) THEN
    RAISE EXCEPTION 'Só revisor ou admin altera a fila.' USING ERRCODE = '42501';
  END IF;
  IF p_status NOT IN ('aberta', 'respondida', 'sem_fonte', 'descartada') THEN
    RAISE EXCEPTION 'status inválido: %', p_status;
  END IF;
  UPDATE public.lacunas
     SET status = p_status, nota = coalesce(left(p_nota, 1000), nota),
         duvida_id = coalesce(p_duvida, duvida_id), status_em = now()
   WHERE chave = p_chave;
  RETURN FOUND;
END;
$$;
