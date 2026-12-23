-- Converte as resoluções que já existem para a ficha de solução.
--
-- anexar_ficha grava só a ficha numa resolução que já existe (a mesma chave
-- de registrar_resolucao: documento + pergunta). Não mexe no texto, no
-- status nem nos votos: a ficha sai do texto já aprovado (notebooklm/agente.py
-- --converter), então a aprovação continua valendo. Devolve se achou a
-- resolução.

CREATE OR REPLACE FUNCTION public.anexar_ficha(p_pergunta TEXT, p_doc_type TEXT, p_ficha JSONB)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF jsonb_typeof(p_ficha) IS DISTINCT FROM 'object' THEN
    RETURN false;
  END IF;
  UPDATE public.resolucoes_conversa
     SET ficha = p_ficha
   WHERE chave = public.duvida_chave(coalesce(p_doc_type, '') || ' ' || p_pergunta);
  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION public.anexar_ficha(TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.anexar_ficha(TEXT, TEXT, JSONB) TO service_role;
