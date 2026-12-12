-- Desempenho apontado pelo Performance Advisor do Supabase.
-- 1. Índices nas chaves estrangeiras sem índice (joins e exclusões em cascata).
CREATE INDEX IF NOT EXISTS idx_duvidas_fiscais_reviewed_by ON public.duvidas_fiscais (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_feedback_diagnostico_consulta_id ON public.feedback_diagnostico (consulta_id);
CREATE INDEX IF NOT EXISTS idx_feedback_diagnostico_solucao_id ON public.feedback_diagnostico (solucao_id);
CREATE INDEX IF NOT EXISTS idx_focus_field_mapping_documentation_source_id ON public.focus_field_mapping (documentation_source_id);
CREATE INDEX IF NOT EXISTS idx_focus_field_mapping_versao_anterior_id ON public.focus_field_mapping (versao_anterior_id);
CREATE INDEX IF NOT EXISTS idx_lacunas_duvida_id ON public.lacunas (duvida_id);
CREATE INDEX IF NOT EXISTS idx_legal_sources_revogado_por_source_id ON public.legal_sources (revogado_por_source_id);
CREATE INDEX IF NOT EXISTS idx_legal_sources_versao_anterior_id ON public.legal_sources (versao_anterior_id);
CREATE INDEX IF NOT EXISTS idx_normative_rules_created_by ON public.normative_rules (created_by);
CREATE INDEX IF NOT EXISTS idx_normative_rules_reviewed_by ON public.normative_rules (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_rejection_code_catalog_versao_anterior_id ON public.rejection_code_catalog (versao_anterior_id);
CREATE INDEX IF NOT EXISTS idx_rule_versions_changed_by ON public.rule_versions (changed_by);
CREATE INDEX IF NOT EXISTS idx_rule_versions_source_id ON public.rule_versions (source_id);
CREATE INDEX IF NOT EXISTS idx_scrape_dead_letter_resolved_by ON public.scrape_dead_letter (resolved_by);
CREATE INDEX IF NOT EXISTS idx_scrape_logs_source_id ON public.scrape_logs (source_id);
CREATE INDEX IF NOT EXISTS idx_solucoes_criado_por ON public.solucoes (criado_por);
CREATE INDEX IF NOT EXISTS idx_tax_parameters_created_by ON public.tax_parameters (created_by);
CREATE INDEX IF NOT EXISTS idx_tax_parameters_reviewed_by ON public.tax_parameters (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_tax_parameters_source_id ON public.tax_parameters (source_id);
CREATE INDEX IF NOT EXISTS idx_validation_feedback_created_by ON public.validation_feedback (created_by);
CREATE INDEX IF NOT EXISTS idx_validation_feedback_documentation_source_id ON public.validation_feedback (documentation_source_id);
CREATE INDEX IF NOT EXISTS idx_validation_feedback_focus_mapping_id ON public.validation_feedback (focus_mapping_id);
CREATE INDEX IF NOT EXISTS idx_validation_feedback_rejection_catalog_id ON public.validation_feedback (rejection_catalog_id);
CREATE INDEX IF NOT EXISTS idx_validation_feedback_rule_id ON public.validation_feedback (rule_id);

-- 2. Políticas de RLS: auth.uid() dentro de SELECT é avaliado uma vez por consulta,
--    não uma vez por linha. A regra de acesso continua a mesma.
ALTER POLICY user_roles_read_own ON public.user_roles USING ((((SELECT auth.uid()) = user_id) OR is_admin()));
ALTER POLICY normative_rules_insert ON public.normative_rules WITH CHECK ((is_reviewer_or_admin() AND (created_by = (SELECT auth.uid()))));
ALTER POLICY validation_feedback_read ON public.validation_feedback USING ((is_reviewer_or_admin() OR (created_by = (SELECT auth.uid()))));
ALTER POLICY consultas_select_own ON public.consultas USING ((user_id = (SELECT auth.uid())));
ALTER POLICY consultas_insert_own ON public.consultas WITH CHECK ((user_id = (SELECT auth.uid())));
ALTER POLICY consultas_delete_own ON public.consultas USING ((user_id = (SELECT auth.uid())));
ALTER POLICY solucoes_insert_own ON public.solucoes WITH CHECK ((criado_por = (SELECT auth.uid())));
ALTER POLICY solucoes_delete_own_or_admin ON public.solucoes USING (((criado_por = (SELECT auth.uid())) OR is_admin()));
ALTER POLICY feedback_select_own ON public.feedback_diagnostico USING ((user_id = (SELECT auth.uid())));
ALTER POLICY feedback_insert_own ON public.feedback_diagnostico WITH CHECK (((user_id = (SELECT auth.uid())) AND ((consulta_id IS NULL) OR (EXISTS ( SELECT 1
   FROM consultas c
  WHERE ((c.id = feedback_diagnostico.consulta_id) AND (c.user_id = (SELECT auth.uid()))))))));
ALTER POLICY feedback_delete_own ON public.feedback_diagnostico USING ((user_id = (SELECT auth.uid())));
