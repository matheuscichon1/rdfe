-- Endurece funções apontadas pelo Security Advisor do Supabase.
--
-- 1. prune_old_scrape_logs era SECURITY DEFINER e executável por anon:
--    qualquer visitante podia apagar o log de varreduras pela API REST.
-- 2. Funções de gatilho e de evento não precisam ser chamadas pela API:
--    o gatilho dispara sem EXECUTE para quem altera a tabela.
-- 3. Funções de LGPD já exigem admin por dentro; tiramos de anon também.
-- 4. search_path fixo em todas as funções que estavam com caminho mutável.

REVOKE EXECUTE ON FUNCTION public.prune_old_scrape_logs(integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.flag_rules_on_source_change() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.record_rule_version() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.trg_feedback_lacuna() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.trg_legal_sources_passages() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.anonymize_incidental_pii(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.mark_pii_clean(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.anonymize_incidental_pii(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_pii_clean(uuid) TO authenticated;

ALTER FUNCTION public.set_updated_at() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.prevent_physical_delete() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.record_rule_version() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.flag_rules_on_source_change() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.auth_role() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.is_reviewer_or_admin() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.is_admin() SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.anonymize_incidental_pii(uuid) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.prune_old_scrape_logs(integer) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.mark_pii_clean(uuid) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.duvida_chave(text) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.fonte_oficial(text) SET search_path = public, extensions, pg_temp;
ALTER FUNCTION public.lacuna_chave(text, text, text) SET search_path = public, extensions, pg_temp;
