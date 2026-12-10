-- Cota diária da resposta com busca na web (POST /v1/ask/web).
-- Cada chamada custa crédito da API do Claude, e o cadastro no site é aberto,
-- então o uso é contado por usuário e no total do dia.

CREATE TABLE IF NOT EXISTS public.web_answer_usage (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  dia date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo')::date,
  usos integer NOT NULL DEFAULT 0 CHECK (usos >= 0),
  PRIMARY KEY (user_id, dia)
);

ALTER TABLE public.web_answer_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.web_answer_usage FROM anon, authenticated;

-- Reserva um uso, se houver cota. Devolve quantos usos o usuário ainda tem
-- hoje depois desta reserva, ou -1 (cota do usuário) / -2 (cota total).
CREATE OR REPLACE FUNCTION public.consume_web_answer_quota(
  p_user_id uuid,
  p_limit_user integer,
  p_limit_total integer
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_dia date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_total integer;
  v_user integer;
BEGIN
  -- Serializa as reservas do dia para a cota total não estourar em corrida.
  PERFORM pg_advisory_xact_lock(hashtext('web_answer_usage:' || v_dia::text));

  SELECT coalesce(sum(usos), 0) INTO v_total FROM web_answer_usage WHERE dia = v_dia;
  IF v_total >= p_limit_total THEN
    RETURN -2;
  END IF;

  SELECT usos INTO v_user FROM web_answer_usage WHERE user_id = p_user_id AND dia = v_dia;
  IF coalesce(v_user, 0) >= p_limit_user THEN
    RETURN -1;
  END IF;

  INSERT INTO web_answer_usage (user_id, dia, usos) VALUES (p_user_id, v_dia, 1)
  ON CONFLICT (user_id, dia) DO UPDATE SET usos = web_answer_usage.usos + 1
  RETURNING usos INTO v_user;

  RETURN p_limit_user - v_user;
END;
$$;

-- Devolve o uso reservado quando a chamada à API falhou.
CREATE OR REPLACE FUNCTION public.refund_web_answer_quota(p_user_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE web_answer_usage SET usos = greatest(usos - 1, 0)
  WHERE user_id = p_user_id AND dia = (now() AT TIME ZONE 'America/Sao_Paulo')::date;
$$;

REVOKE ALL ON FUNCTION public.consume_web_answer_quota(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refund_web_answer_quota(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_web_answer_quota(uuid, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.refund_web_answer_quota(uuid) TO service_role;
