-- ============================================================================
-- CAVOK Validador Fiscal — Row Level Security (RLS) Policies
-- Roles: admin, revisor, leitor
-- ============================================================================

CREATE OR REPLACE FUNCTION public.auth_role()
RETURNS app_role LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT coalesce(
    (SELECT role FROM public.user_roles WHERE user_id = auth.uid()),
    'leitor'::app_role
  );
$$;

CREATE OR REPLACE FUNCTION public.is_reviewer_or_admin()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT public.auth_role() IN ('revisor'::app_role, 'admin'::app_role);
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT public.auth_role() = 'admin'::app_role;
$$;

-- Enable RLS on all tables
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.legal_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.normative_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rule_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scrape_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scrape_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scrape_dead_letter ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_events ENABLE ROW LEVEL SECURITY;

-- user_roles: users can read own role; admins can manage all
CREATE POLICY "user_roles_read_own" ON public.user_roles
  FOR SELECT USING (auth.uid() = user_id OR public.is_admin());
CREATE POLICY "user_roles_admin_all" ON public.user_roles
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- legal_sources: public/leitor read-only for full transparency; write restricted to revisor/admin
CREATE POLICY "legal_sources_public_read" ON public.legal_sources
  FOR SELECT USING (true);
CREATE POLICY "legal_sources_reviewer_insert" ON public.legal_sources
  FOR INSERT WITH CHECK (public.is_reviewer_or_admin());
CREATE POLICY "legal_sources_reviewer_update" ON public.legal_sources
  FOR UPDATE USING (public.is_reviewer_or_admin()) WITH CHECK (public.is_reviewer_or_admin());

-- normative_rules:
-- Public/leitor can only read approved & vigente rules
-- Revisor/admin can read all rules (including pending_review / rejected)
CREATE POLICY "normative_rules_read" ON public.normative_rules
  FOR SELECT USING (
    (status = 'approved'::rule_review_status AND vigente = true)
    OR public.is_reviewer_or_admin()
  );

-- Manual ingestion / creation: revisor/admin only, and created_by MUST equal auth.uid()
CREATE POLICY "normative_rules_insert" ON public.normative_rules
  FOR INSERT WITH CHECK (
    public.is_reviewer_or_admin()
    AND created_by = auth.uid()
  );

-- Approval/rejection/update: revisor/admin only
CREATE POLICY "normative_rules_update" ON public.normative_rules
  FOR UPDATE USING (public.is_reviewer_or_admin()) WITH CHECK (public.is_reviewer_or_admin());

-- rule_versions: readable by everyone for approved rules, or by revisor/admin for all
CREATE POLICY "rule_versions_read" ON public.rule_versions
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.normative_rules r
      WHERE r.id = rule_versions.rule_id
        AND ((r.status = 'approved'::rule_review_status AND r.vigente = true) OR public.is_reviewer_or_admin())
    )
  );

-- scrape_targets, scrape_logs, scrape_dead_letter, notification_events:
-- Read allowed for authenticated users (status pill), write restricted to admin
CREATE POLICY "scrape_targets_read" ON public.scrape_targets FOR SELECT USING (true);
CREATE POLICY "scrape_targets_admin_write" ON public.scrape_targets FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "scrape_logs_read" ON public.scrape_logs FOR SELECT USING (true);
CREATE POLICY "scrape_dead_letter_read" ON public.scrape_dead_letter FOR SELECT USING (public.is_reviewer_or_admin());
CREATE POLICY "scrape_dead_letter_admin_write" ON public.scrape_dead_letter FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "notification_events_read" ON public.notification_events FOR SELECT USING (public.is_reviewer_or_admin());

-- Storage policies for 'legal-sources' bucket
CREATE POLICY "legal_sources_storage_public_read" ON storage.objects
  FOR SELECT USING (bucket_id = 'legal-sources');
CREATE POLICY "legal_sources_storage_reviewer_insert" ON storage.objects
  FOR INSERT WITH CHECK (bucket_id = 'legal-sources' AND public.is_reviewer_or_admin());
