-- ============================================================================
-- Base de conhecimento do agente "analista tributário"
-- ----------------------------------------------------------------------------
-- O agente agendado (agentes/analista-tributario/) lê soluções de consulta,
-- respostas a consultas das SEFAZ, legislação, diário oficial e notas
-- técnicas, e grava aqui o que aprendeu, sempre com o trecho literal da fonte.
-- Antes de gravar, o verificador do agente confere que cada trecho existe na
-- fonte, que a base legal citada está nos trechos e que todo número da
-- resposta aparece nos trechos. Itens só de fontes oficiais (.gov.br) e
-- verificados entram aprovados; os demais ficam pendentes para um revisor.
-- Só as aprovadas alimentam o modo Perguntar. Revisor pode rejeitar a
-- qualquer momento no Painel.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.duvidas_fiscais (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pergunta TEXT NOT NULL CHECK (length(pergunta) BETWEEN 10 AND 500),
  resposta TEXT NOT NULL CHECK (length(resposta) BETWEEN 40 AND 4000),
  tema TEXT CHECK (tema IS NULL OR length(tema) <= 80),
  doc_type TEXT CHECK (doc_type IS NULL OR doc_type IN ('nfe','nfce','cte','cteos','mdfe','nfse','bpe','gtve')),
  uf CHAR(2) CHECK (uf IS NULL OR uf ~ '^[A-Z]{2}$'),
  codigos_rejeicao TEXT[] NOT NULL DEFAULT '{}',
  base_legal TEXT[] NOT NULL DEFAULT '{}',
  fontes JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(fontes) = 'array'),
  tipo_fonte TEXT CHECK (tipo_fonte IS NULL OR tipo_fonte IN
    ('solucao_consulta','resposta_consulta_uf','legislacao','diario_oficial','nota_tecnica','orientacao_oficial')),
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','aprovada','rejeitada')),
  chave TEXT NOT NULL UNIQUE,
  criado_por TEXT NOT NULL DEFAULT 'analista-tributario',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_by UUID REFERENCES auth.users(id),
  reviewed_at TIMESTAMPTZ,
  tsv TSVECTOR GENERATED ALWAYS AS (
    setweight(to_tsvector('public.pt_unaccent'::regconfig, pergunta), 'A') ||
    setweight(to_tsvector('public.pt_unaccent'::regconfig, resposta), 'B')
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_duvidas_fiscais_tsv ON public.duvidas_fiscais USING GIN (tsv);
CREATE INDEX IF NOT EXISTS idx_duvidas_fiscais_status ON public.duvidas_fiscais (status, created_at DESC);

ALTER TABLE public.duvidas_fiscais ENABLE ROW LEVEL SECURITY;

-- Qualquer um lê as aprovadas; revisor/admin leem todas e mudam o status.
DROP POLICY IF EXISTS duvidas_le_aprovadas ON public.duvidas_fiscais;
CREATE POLICY duvidas_le_aprovadas ON public.duvidas_fiscais
  FOR SELECT USING (status = 'aprovada' OR public.is_reviewer_or_admin());
DROP POLICY IF EXISTS duvidas_revisor_atualiza ON public.duvidas_fiscais;
CREATE POLICY duvidas_revisor_atualiza ON public.duvidas_fiscais
  FOR UPDATE USING (public.is_reviewer_or_admin()) WITH CHECK (public.is_reviewer_or_admin());
-- Sem política de INSERT/DELETE: só o agente (pela função abaixo, com a
-- conexão de serviço) grava.

-- Chave de deduplicação: a pergunta sem acento, caixa e pontuação.
CREATE OR REPLACE FUNCTION public.duvida_chave(p TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT btrim(regexp_replace(lower(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(p, ''))), '[^a-z0-9]+', ' ', 'g'));
$$;

-- Fonte oficial: https em domínio .gov.br.
CREATE OR REPLACE FUNCTION public.fonte_oficial(p_url TEXT)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(p_url, '') ~* '^https://([a-z0-9-]+\.)+gov\.br(/|$|[?#])';
$$;

-- Importa um item. Toda fonte precisa de URL https e do trecho literal lido
-- (30+ caracteres). Com p_publicar e todas as fontes oficiais, entra aprovado;
-- senão, pendente. Devolve o id, ou NULL se a pergunta já existia.
CREATE OR REPLACE FUNCTION public.importar_duvida_fiscal(
  p_pergunta TEXT,
  p_resposta TEXT,
  p_fontes JSONB,
  p_tema TEXT DEFAULT NULL,
  p_doc_type TEXT DEFAULT NULL,
  p_uf TEXT DEFAULT NULL,
  p_codigos TEXT[] DEFAULT '{}',
  p_base_legal TEXT[] DEFAULT '{}',
  p_tipo_fonte TEXT DEFAULT NULL,
  p_publicar BOOLEAN DEFAULT FALSE
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_id UUID;
  v_fonte JSONB;
  v_oficial BOOLEAN := TRUE;
BEGIN
  IF p_fontes IS NULL OR jsonb_typeof(p_fontes) <> 'array' OR jsonb_array_length(p_fontes) = 0 THEN
    RAISE EXCEPTION 'Informe ao menos uma fonte (lista de {"url","titulo","trecho"}).';
  END IF;
  FOR v_fonte IN SELECT * FROM jsonb_array_elements(p_fontes) LOOP
    IF coalesce(v_fonte->>'url', '') !~ '^https://' THEN
      RAISE EXCEPTION 'Fonte sem URL https: %', v_fonte;
    END IF;
    IF length(btrim(coalesce(v_fonte->>'trecho', ''))) < 30 THEN
      RAISE EXCEPTION 'Fonte sem o trecho literal lido (30+ caracteres): %', v_fonte->>'url';
    END IF;
    v_oficial := v_oficial AND public.fonte_oficial(v_fonte->>'url');
  END LOOP;
  INSERT INTO public.duvidas_fiscais (pergunta, resposta, fontes, tema, doc_type, uf, codigos_rejeicao, base_legal,
                                      tipo_fonte, status, chave)
  VALUES (trim(p_pergunta), trim(p_resposta), p_fontes, nullif(trim(p_tema), ''), nullif(lower(trim(p_doc_type)), ''),
          nullif(upper(trim(p_uf)), ''), coalesce(p_codigos, '{}'), coalesce(p_base_legal, '{}'),
          nullif(trim(p_tipo_fonte), ''),
          CASE WHEN p_publicar AND v_oficial THEN 'aprovada' ELSE 'pendente' END,
          public.duvida_chave(p_pergunta))
  ON CONFLICT (chave) DO NOTHING
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.importar_duvida_fiscal(TEXT, TEXT, JSONB, TEXT, TEXT, TEXT, TEXT[], TEXT[], TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;

-- Importa vários itens de uma vez (o verificador do agente manda um JSON).
-- Um item com erro não derruba os outros. Devolve a contagem e os erros.
CREATE OR REPLACE FUNCTION public.importar_duvidas_lote(p_itens JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_item JSONB;
  v_id UUID;
  v_novas INT := 0;
  v_dup INT := 0;
  v_erros JSONB := '[]'::jsonb;
BEGIN
  IF jsonb_typeof(p_itens) <> 'array' THEN RAISE EXCEPTION 'Esperava uma lista de itens.'; END IF;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_itens) LOOP
    BEGIN
      v_id := public.importar_duvida_fiscal(
        v_item->>'pergunta', v_item->>'resposta', v_item->'fontes', v_item->>'tema', v_item->>'doc_type', v_item->>'uf',
        coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(v_item->'codigos_rejeicao', '[]'::jsonb))), '{}'),
        coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(v_item->'base_legal', '[]'::jsonb))), '{}'),
        v_item->>'tipo_fonte', coalesce((v_item->>'publicar')::boolean, FALSE));
      IF v_id IS NULL THEN v_dup := v_dup + 1; ELSE v_novas := v_novas + 1; END IF;
    EXCEPTION WHEN OTHERS THEN
      v_erros := v_erros || jsonb_build_object('pergunta', left(v_item->>'pergunta', 120), 'erro', SQLERRM);
    END;
  END LOOP;
  RETURN jsonb_build_object('novas', v_novas, 'duplicadas', v_dup, 'erros', v_erros);
END;
$$;
REVOKE ALL ON FUNCTION public.importar_duvidas_lote(JSONB) FROM PUBLIC, anon, authenticated;

-- Fontes que o agente já leu, para não reler na próxima rodada.
CREATE TABLE IF NOT EXISTS public.analista_fontes (
  url TEXT PRIMARY KEY CHECK (url ~ '^https://'),
  tipo TEXT NOT NULL CHECK (tipo IN
    ('solucao_consulta','resposta_consulta_uf','legislacao','diario_oficial','nota_tecnica','orientacao_oficial')),
  orgao TEXT,
  ref TEXT,
  titulo TEXT,
  publicado_em DATE,
  hash TEXT,
  itens INT NOT NULL DEFAULT 0,
  observacao TEXT,
  lido_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_analista_fontes_tipo ON public.analista_fontes (tipo, publicado_em DESC);
ALTER TABLE public.analista_fontes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS analista_fontes_revisor ON public.analista_fontes;
CREATE POLICY analista_fontes_revisor ON public.analista_fontes FOR SELECT USING (public.is_reviewer_or_admin());

-- Uma linha por rodada do agente: o Painel mostra quando rodou e o que trouxe.
CREATE TABLE IF NOT EXISTS public.analista_rodadas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inicio TIMESTAMPTZ NOT NULL DEFAULT now(),
  fim TIMESTAMPTZ,
  fontes_lidas INT NOT NULL DEFAULT 0,
  itens_novos INT NOT NULL DEFAULT 0,
  itens_recusados INT NOT NULL DEFAULT 0,
  resumo TEXT CHECK (resumo IS NULL OR length(resumo) <= 4000)
);
CREATE INDEX IF NOT EXISTS idx_analista_rodadas_inicio ON public.analista_rodadas (inicio DESC);
ALTER TABLE public.analista_rodadas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS analista_rodadas_revisor ON public.analista_rodadas;
CREATE POLICY analista_rodadas_revisor ON public.analista_rodadas FOR SELECT USING (public.is_reviewer_or_admin());

-- Busca nas dúvidas aprovadas, para o modo Perguntar.
CREATE OR REPLACE FUNCTION public.buscar_duvidas(p_q TEXT, p_limit INT DEFAULT 3)
RETURNS TABLE (id UUID, pergunta TEXT, resposta TEXT, base_legal TEXT[], tema TEXT, rank REAL)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT d.id, d.pergunta, d.resposta, d.base_legal, d.tema,
         ts_rank(d.tsv, x.q) AS rank
  FROM public.duvidas_fiscais d
  -- OU entre os termos: a pergunta do usuário raramente repete todas as
  -- palavras da dúvida gravada.
  CROSS JOIN LATERAL (
    SELECT nullif(replace(plainto_tsquery('public.pt_unaccent'::regconfig, left(coalesce(p_q, ''), 600))::text, ' & ', ' | '), '')::tsquery AS q
  ) x
  WHERE d.status = 'aprovada' AND x.q IS NOT NULL AND d.tsv @@ x.q
  ORDER BY rank DESC
  LIMIT least(greatest(coalesce(p_limit, 3), 1), 10);
$$;
