-- ============================================================================
-- Migration 016: fila do que a base não sabe e prova de qualidade da IA
-- ============================================================================
-- lacunas: perguntas que voltaram sem resposta no Perguntar, ou que alguém
-- marcou como "Não ajudou". Ordenadas por frequência, viram a pauta do
-- agente analista tributário.
-- ia_avaliacoes: resultado de cada rodada da prova de qualidade (avaliacao/ia).
-- Só cria tabelas, funções e um gatilho novos; não altera dados existentes.

CREATE TABLE IF NOT EXISTS public.lacunas (
  chave TEXT PRIMARY KEY CHECK (length(chave) BETWEEN 2 AND 300),
  pergunta TEXT NOT NULL CHECK (length(pergunta) BETWEEN 2 AND 2000),
  doc_type TEXT CHECK (doc_type IS NULL OR doc_type ~ '^[a-z]{2,8}$'),
  codigo_rejeicao TEXT CHECK (codigo_rejeicao IS NULL OR codigo_rejeicao ~ '^[0-9]{3,4}$'),
  sem_base INT NOT NULL DEFAULT 0 CHECK (sem_base >= 0),
  nao_resolveu INT NOT NULL DEFAULT 0 CHECK (nao_resolveu >= 0),
  primeira TIMESTAMPTZ NOT NULL DEFAULT now(),
  ultima TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL DEFAULT 'aberta'
    CHECK (status IN ('aberta', 'respondida', 'sem_fonte', 'descartada')),
  nota TEXT CHECK (nota IS NULL OR length(nota) <= 1000),
  duvida_id UUID REFERENCES public.duvidas_fiscais(id) ON DELETE SET NULL,
  status_em TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_lacunas_status ON public.lacunas (status, ultima DESC);

ALTER TABLE public.lacunas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS lacunas_select_reviewer ON public.lacunas;
CREATE POLICY lacunas_select_reviewer ON public.lacunas
  FOR SELECT TO authenticated USING (public.is_reviewer_or_admin());
REVOKE ALL ON public.lacunas FROM anon;
GRANT SELECT ON public.lacunas TO authenticated;

-- Chave: código de rejeição + documento quando a pergunta cita um código;
-- senão, a pergunta sem acento, caixa e pontuação (mesma regra das dúvidas).
CREATE OR REPLACE FUNCTION public.lacuna_chave(p_pergunta TEXT, p_doc_type TEXT, p_codigo TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_codigo ~ '^[0-9]{3,4}$' THEN 'rej:' || p_codigo || ':' || coalesce(nullif(p_doc_type, ''), 'nfe')
    ELSE left(public.duvida_chave(p_pergunta), 300)
  END;
$$;

-- Registra uma ocorrência. Uma lacuna já respondida que volta a aparecer sem
-- resposta é reaberta: a resposta gravada não está cobrindo a pergunta.
CREATE OR REPLACE FUNCTION public.registrar_lacuna(
  p_pergunta TEXT,
  p_doc_type TEXT DEFAULT NULL,
  p_codigo TEXT DEFAULT NULL,
  p_tipo TEXT DEFAULT 'sem_base'
) RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_chave TEXT;
  v_perg TEXT := left(btrim(coalesce(p_pergunta, '')), 2000);
BEGIN
  IF p_tipo NOT IN ('sem_base', 'nao_resolveu') THEN
    RAISE EXCEPTION 'tipo inválido: %', p_tipo;
  END IF;
  IF length(v_perg) < 2 THEN RETURN NULL; END IF;
  v_chave := public.lacuna_chave(v_perg, p_doc_type, p_codigo);
  IF v_chave IS NULL OR length(v_chave) < 2 THEN RETURN NULL; END IF;
  INSERT INTO public.lacunas AS l (chave, pergunta, doc_type, codigo_rejeicao, sem_base, nao_resolveu)
  VALUES (v_chave, v_perg, nullif(p_doc_type, ''), CASE WHEN p_codigo ~ '^[0-9]{3,4}$' THEN p_codigo END,
          CASE WHEN p_tipo = 'sem_base' THEN 1 ELSE 0 END,
          CASE WHEN p_tipo = 'nao_resolveu' THEN 1 ELSE 0 END)
  ON CONFLICT (chave) DO UPDATE SET
    pergunta = excluded.pergunta,
    sem_base = l.sem_base + excluded.sem_base,
    nao_resolveu = l.nao_resolveu + excluded.nao_resolveu,
    ultima = now(),
    status = CASE WHEN l.status = 'respondida' THEN 'aberta' ELSE l.status END,
    status_em = CASE WHEN l.status = 'respondida' THEN now() ELSE l.status_em END;
  RETURN v_chave;
END;
$$;
REVOKE ALL ON FUNCTION public.registrar_lacuna(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_lacuna(TEXT, TEXT, TEXT, TEXT) TO service_role;

-- Fila: abertas, e as "sem fonte" há mais de 14 dias (vale tentar de novo).
-- "Não ajudou" pesa o dobro de "sem resposta": alguém leu e não resolveu.
CREATE OR REPLACE FUNCTION public.fila_lacunas(p_limit INT DEFAULT 20)
RETURNS TABLE (chave TEXT, pergunta TEXT, doc_type TEXT, codigo_rejeicao TEXT, sem_base INT,
               nao_resolveu INT, peso INT, status TEXT, nota TEXT, primeira TIMESTAMPTZ, ultima TIMESTAMPTZ)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.is_reviewer_or_admin() OR coalesce(auth.role(), '') = 'service_role'
          OR current_user IN ('postgres', 'service_role', 'supabase_admin')) THEN
    RAISE EXCEPTION 'Fila disponível só para revisor ou admin.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT l.chave, l.pergunta, l.doc_type, l.codigo_rejeicao, l.sem_base, l.nao_resolveu,
           (l.sem_base + 2 * l.nao_resolveu) AS peso, l.status, l.nota, l.primeira, l.ultima
    FROM public.lacunas l
    WHERE l.status = 'aberta'
       OR (l.status = 'sem_fonte' AND coalesce(l.status_em, l.ultima) < now() - interval '14 days')
    ORDER BY (l.sem_base + 2 * l.nao_resolveu) DESC, l.ultima DESC
    LIMIT greatest(1, least(coalesce(p_limit, 20), 200));
END;
$$;
REVOKE ALL ON FUNCTION public.fila_lacunas(INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fila_lacunas(INT) TO authenticated, service_role;

-- Muda o status (revisor no Painel, ou o agente pela conexão de serviço).
CREATE OR REPLACE FUNCTION public.marcar_lacuna(
  p_chave TEXT,
  p_status TEXT,
  p_nota TEXT DEFAULT NULL,
  p_duvida UUID DEFAULT NULL
) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.is_reviewer_or_admin() OR coalesce(auth.role(), '') = 'service_role'
          OR current_user IN ('postgres', 'service_role', 'supabase_admin')) THEN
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
REVOKE ALL ON FUNCTION public.marcar_lacuna(TEXT, TEXT, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.marcar_lacuna(TEXT, TEXT, TEXT, UUID) TO authenticated, service_role;

-- "Isso resolveu? Não" no diagnóstico de rejeição também entra na fila.
CREATE OR REPLACE FUNCTION public.trg_feedback_lacuna()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT NEW.resolveu AND NEW.solucao_id IS NULL THEN
    PERFORM public.registrar_lacuna('Rejeição ' || NEW.codigo_rejeicao, NEW.doc_type, NEW.codigo_rejeicao, 'nao_resolveu');
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS feedback_lacuna ON public.feedback_diagnostico;
CREATE TRIGGER feedback_lacuna AFTER INSERT ON public.feedback_diagnostico
  FOR EACH ROW EXECUTE FUNCTION public.trg_feedback_lacuna();

-- ----------------------------------------------------------------------------
-- Prova de qualidade da IA
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ia_avaliacoes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  origem TEXT NOT NULL DEFAULT 'manual' CHECK (origem IN ('noturna', 'manual')),
  modelo TEXT NOT NULL CHECK (length(modelo) BETWEEN 1 AND 300),
  perguntas INT NOT NULL CHECK (perguntas >= 0),
  nota NUMERIC(4,2) NOT NULL CHECK (nota BETWEEN 0 AND 10),
  nota_sem_lacunas NUMERIC(4,2) CHECK (nota_sem_lacunas IS NULL OR nota_sem_lacunas BETWEEN 0 AND 10),
  respondidas_ia INT NOT NULL DEFAULT 0,
  segundos_medio NUMERIC(6,1),
  detalhes JSONB NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_ia_avaliacoes_created ON public.ia_avaliacoes (created_at DESC);
ALTER TABLE public.ia_avaliacoes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ia_avaliacoes_select_reviewer ON public.ia_avaliacoes;
CREATE POLICY ia_avaliacoes_select_reviewer ON public.ia_avaliacoes
  FOR SELECT TO authenticated USING (public.is_reviewer_or_admin());
REVOKE ALL ON public.ia_avaliacoes FROM anon;
GRANT SELECT ON public.ia_avaliacoes TO authenticated;
