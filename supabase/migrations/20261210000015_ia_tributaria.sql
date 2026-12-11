-- IA tributária do Perguntar (POST /v1/ask com ANTHROPIC_API_KEY).
-- Cada resposta nova custa crédito da API do Claude e o Perguntar é aberto a
-- visitantes, então:
--   * ia_uso conta as respostas novas do dia por usuário ('u:<id>') e dos
--     visitantes juntos ('anon'), com um teto total;
--   * ia_respostas guarda a resposta pelo hash da pergunta + material: a
--     mesma pergunta com o mesmo material não paga de novo.

CREATE TABLE IF NOT EXISTS public.ia_uso (
  chave text NOT NULL,
  dia date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo')::date,
  usos integer NOT NULL DEFAULT 0 CHECK (usos >= 0),
  PRIMARY KEY (chave, dia)
);
ALTER TABLE public.ia_uso ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ia_uso FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.ia_respostas (
  chave text PRIMARY KEY,
  pergunta text NOT NULL,
  doc_type text,
  resposta jsonb NOT NULL,
  modelo text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ia_respostas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ia_respostas FROM anon, authenticated;
CREATE INDEX IF NOT EXISTS ia_respostas_created_at_idx ON public.ia_respostas (created_at);

-- Reserva uma resposta, se houver cota. Devolve quantas ainda restam hoje
-- para a chave, ou -1 (cota da chave) / -2 (cota total).
CREATE OR REPLACE FUNCTION public.consumir_cota_ia(
  p_chave text,
  p_limite_chave integer,
  p_limite_total integer
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_dia date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_total integer;
  v_chave integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('ia_uso:' || v_dia::text));

  SELECT coalesce(sum(usos), 0) INTO v_total FROM ia_uso WHERE dia = v_dia;
  IF v_total >= p_limite_total THEN
    RETURN -2;
  END IF;

  SELECT usos INTO v_chave FROM ia_uso WHERE chave = p_chave AND dia = v_dia;
  IF coalesce(v_chave, 0) >= p_limite_chave THEN
    RETURN -1;
  END IF;

  INSERT INTO ia_uso (chave, dia, usos) VALUES (p_chave, v_dia, 1)
  ON CONFLICT (chave, dia) DO UPDATE SET usos = ia_uso.usos + 1
  RETURNING usos INTO v_chave;

  RETURN p_limite_chave - v_chave;
END;
$$;

-- Devolve a reserva quando a chamada à API falhou.
CREATE OR REPLACE FUNCTION public.devolver_cota_ia(p_chave text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE ia_uso SET usos = greatest(usos - 1, 0)
  WHERE chave = p_chave AND dia = (now() AT TIME ZONE 'America/Sao_Paulo')::date;
$$;

REVOKE ALL ON FUNCTION public.consumir_cota_ia(text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.devolver_cota_ia(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consumir_cota_ia(text, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.devolver_cota_ia(text) TO service_role;
GRANT ALL ON public.ia_uso, public.ia_respostas TO service_role;
