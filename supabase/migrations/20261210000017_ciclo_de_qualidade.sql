-- ============================================================================
-- Migration 017: ciclo de qualidade da IA
-- ============================================================================
-- Toda pergunta que a prova de qualidade reprovar (nota abaixo de 7) entra na
-- fila do que a base não sabe, com o motivo da reprovação. Quando a mesma
-- pergunta volta a passar, o contador zera e, se a prova era o único motivo
-- da lacuna, ela é fechada como respondida.
-- Só acrescenta colunas e funções; não altera dados existentes.

ALTER TABLE public.lacunas ADD COLUMN IF NOT EXISTS reprovada INT NOT NULL DEFAULT 0 CHECK (reprovada >= 0);
ALTER TABLE public.lacunas ADD COLUMN IF NOT EXISTS ultima_falha TEXT CHECK (ultima_falha IS NULL OR length(ultima_falha) <= 1000);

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
  IF p_tipo NOT IN ('sem_base', 'nao_resolveu', 'reprovada') THEN
    RAISE EXCEPTION 'tipo inválido: %', p_tipo;
  END IF;
  IF length(v_perg) < 2 THEN RETURN NULL; END IF;
  v_chave := public.lacuna_chave(v_perg, p_doc_type, p_codigo);
  IF v_chave IS NULL OR length(v_chave) < 2 THEN RETURN NULL; END IF;
  INSERT INTO public.lacunas AS l (chave, pergunta, doc_type, codigo_rejeicao, sem_base, nao_resolveu, reprovada)
  VALUES (v_chave, v_perg, nullif(p_doc_type, ''), CASE WHEN p_codigo ~ '^[0-9]{3,4}$' THEN p_codigo END,
          CASE WHEN p_tipo = 'sem_base' THEN 1 ELSE 0 END,
          CASE WHEN p_tipo = 'nao_resolveu' THEN 1 ELSE 0 END,
          CASE WHEN p_tipo = 'reprovada' THEN 1 ELSE 0 END)
  ON CONFLICT (chave) DO UPDATE SET
    pergunta = excluded.pergunta,
    sem_base = l.sem_base + excluded.sem_base,
    nao_resolveu = l.nao_resolveu + excluded.nao_resolveu,
    reprovada = l.reprovada + excluded.reprovada,
    ultima = now(),
    status = CASE WHEN l.status = 'respondida' THEN 'aberta' ELSE l.status END,
    status_em = CASE WHEN l.status = 'respondida' THEN now() ELSE l.status_em END;
  RETURN v_chave;
END;
$$;
REVOKE ALL ON FUNCTION public.registrar_lacuna(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_lacuna(TEXT, TEXT, TEXT, TEXT) TO service_role;

-- Reprovação na prova: registra e guarda o motivo (ex.: "faltou o campo pCBS").
CREATE OR REPLACE FUNCTION public.registrar_reprovacao(
  p_pergunta TEXT,
  p_doc_type TEXT DEFAULT NULL,
  p_codigo TEXT DEFAULT NULL,
  p_falha TEXT DEFAULT NULL
) RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_chave TEXT;
BEGIN
  v_chave := public.registrar_lacuna(p_pergunta, p_doc_type, p_codigo, 'reprovada');
  IF v_chave IS NOT NULL THEN
    UPDATE public.lacunas SET ultima_falha = left(p_falha, 1000) WHERE chave = v_chave;
  END IF;
  RETURN v_chave;
END;
$$;
REVOKE ALL ON FUNCTION public.registrar_reprovacao(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_reprovacao(TEXT, TEXT, TEXT, TEXT) TO service_role;

-- Pergunta que voltou a passar na prova: zera o contador. Se a prova era o
-- único motivo da lacuna (ninguém perguntou sem resposta nem marcou "Não
-- ajudou"), ela é fechada como respondida.
CREATE OR REPLACE FUNCTION public.limpar_reprovacao(
  p_pergunta TEXT,
  p_doc_type TEXT DEFAULT NULL,
  p_codigo TEXT DEFAULT NULL
) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.lacunas
     SET reprovada = 0, ultima_falha = NULL,
         status = CASE WHEN status = 'aberta' AND sem_base = 0 AND nao_resolveu = 0 THEN 'respondida' ELSE status END,
         status_em = CASE WHEN status = 'aberta' AND sem_base = 0 AND nao_resolveu = 0 THEN now() ELSE status_em END,
         nota = CASE WHEN status = 'aberta' AND sem_base = 0 AND nao_resolveu = 0
                     THEN 'Voltou a passar na prova de qualidade.' ELSE nota END
   WHERE chave = public.lacuna_chave(left(btrim(coalesce(p_pergunta, '')), 2000), p_doc_type, p_codigo)
     AND reprovada > 0;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.limpar_reprovacao(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.limpar_reprovacao(TEXT, TEXT, TEXT) TO service_role;

-- A fila passa a mostrar as reprovações. A prova roda toda noite, então o
-- peso dela para de crescer depois de 3 reprovações seguidas.
DROP FUNCTION IF EXISTS public.fila_lacunas(INT);
CREATE FUNCTION public.fila_lacunas(p_limit INT DEFAULT 20)
RETURNS TABLE (chave TEXT, pergunta TEXT, doc_type TEXT, codigo_rejeicao TEXT, sem_base INT,
               nao_resolveu INT, reprovada INT, ultima_falha TEXT, peso INT, status TEXT, nota TEXT,
               primeira TIMESTAMPTZ, ultima TIMESTAMPTZ)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.is_reviewer_or_admin() OR coalesce(auth.role(), '') = 'service_role'
          OR current_user IN ('postgres', 'service_role', 'supabase_admin')) THEN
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
REVOKE ALL ON FUNCTION public.fila_lacunas(INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fila_lacunas(INT) TO authenticated, service_role;
