-- ============================================================================
-- CAVOK Validador Fiscal — Initial Supabase Postgres Schema
-- Append-only, auditable legal_sources + normative_rules + scraping pipeline
-- ============================================================================

-- Extensions
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS vector;

-- Enums
DO $$ BEGIN
  CREATE TYPE esfera_tipo AS ENUM ('Nacional', 'Estadual', 'Municipal');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE source_validation_status AS ENUM ('nao_revisado', 'confirmado', 'obsoleto');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE rule_review_status AS ENUM ('pending_review', 'approved', 'rejected');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE app_role AS ENUM ('admin', 'revisor', 'leitor');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ============================================================================
-- 1. user_roles (maps auth.users -> app_role)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.user_roles (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role app_role NOT NULL DEFAULT 'leitor',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 2. legal_sources (raw, immutable, versioned, append-only)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.legal_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  url TEXT NOT NULL,
  tipo_fonte TEXT NOT NULL, -- RICMS, DOE, DOM, DOU, Nota Técnica, MOC, Convênio/Ajuste SINIEF, etc.
  esfera esfera_tipo NOT NULL DEFAULT 'Nacional',
  uf CHAR(2) NULL,
  titulo TEXT NOT NULL,
  orgao_emissor TEXT NULL,

  -- Full extracted content (never truncated)
  texto_extraido TEXT NOT NULL,
  -- Portuguese full-text search vector
  texto_tsv TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('portuguese', coalesce(titulo, '') || ' ' || coalesce(texto_extraido, ''))
  ) STORED,
  -- Optional semantic embedding (1536 dims for OpenAI/Gemini compatible or 768)
  texto_embedding VECTOR(1536) NULL,
  -- SHA-256 hex hash of texto_extraido for change detection
  texto_hash TEXT NOT NULL,

  data_publicacao DATE NULL,
  data_coletada TIMESTAMPTZ NOT NULL DEFAULT now(),
  coletado_por TEXT NOT NULL, -- 'scraper' | 'manual:<user_id>'

  -- Copy of original PDF/HTML stored in Supabase Storage bucket 'legal-sources'
  arquivo_original_url TEXT NULL,

  status_validacao source_validation_status NOT NULL DEFAULT 'nao_revisado',
  vigente BOOLEAN NOT NULL DEFAULT true,
  revogado_por_source_id UUID NULL REFERENCES public.legal_sources(id) ON DELETE RESTRICT,
  versao_anterior_id UUID NULL REFERENCES public.legal_sources(id) ON DELETE RESTRICT,

  -- LGPD metadata
  pii_detected BOOLEAN NOT NULL DEFAULT false,
  pii_anonymized_at TIMESTAMPTZ NULL,

  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_legal_sources_tsv ON public.legal_sources USING GIN (texto_tsv);
CREATE INDEX IF NOT EXISTS idx_legal_sources_embedding ON public.legal_sources USING hnsw (texto_embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS idx_legal_sources_url_hash ON public.legal_sources (url, texto_hash);
CREATE INDEX IF NOT EXISTS idx_legal_sources_vigente ON public.legal_sources (vigente, status_validacao);
CREATE INDEX IF NOT EXISTS idx_legal_sources_esfera_uf ON public.legal_sources (esfera, uf, tipo_fonte);

-- ============================================================================
-- 3. normative_rules (derived rules used by validator, never physically deleted)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.normative_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  esfera esfera_tipo NOT NULL DEFAULT 'Nacional',
  uf CHAR(2) NULL,
  fonte_tipo TEXT NOT NULL,
  fonte TEXT NOT NULL,
  documento TEXT NOT NULL,
  codigo_rejeicao TEXT NOT NULL DEFAULT 'Norma Vigente',
  doc_type TEXT NOT NULL DEFAULT 'nfe',
  screen_key TEXT NOT NULL DEFAULT 'nfe',
  field_label TEXT NOT NULL,
  rule_desc TEXT NOT NULL,
  correction_suggestion TEXT NOT NULL,

  -- Mandatory FK to legal_sources (no rule without a linked source)
  source_id UUID NOT NULL REFERENCES public.legal_sources(id) ON DELETE RESTRICT,
  -- Exact excerpt from legal_sources.texto_extraido
  trecho_citado TEXT NOT NULL,
  -- Objective confidence score [0, 1]
  confidence_score NUMERIC(4, 3) NOT NULL CHECK (confidence_score >= 0 AND confidence_score <= 1),

  status rule_review_status NOT NULL DEFAULT 'pending_review',
  precisa_revisao BOOLEAN NOT NULL DEFAULT false,
  vigente BOOLEAN NOT NULL DEFAULT true,

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_normative_rules_lookup ON public.normative_rules (status, vigente, doc_type, screen_key);
CREATE INDEX IF NOT EXISTS idx_normative_rules_filters ON public.normative_rules (esfera, uf, fonte_tipo);
CREATE INDEX IF NOT EXISTS idx_normative_rules_source ON public.normative_rules (source_id);
CREATE INDEX IF NOT EXISTS idx_normative_rules_field_trgm ON public.normative_rules USING GIN (field_label gin_trgm_ops);

-- ============================================================================
-- 4. rule_versions (audit history of normative_rules)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.rule_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id UUID NOT NULL REFERENCES public.normative_rules(id) ON DELETE RESTRICT,
  version_number INTEGER NOT NULL,
  source_id UUID NOT NULL REFERENCES public.legal_sources(id) ON DELETE RESTRICT,
  trecho_citado TEXT NOT NULL,
  confidence_score NUMERIC(4, 3) NOT NULL,
  status rule_review_status NOT NULL,
  diff JSONB NOT NULL DEFAULT '{}'::jsonb,
  changed_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (rule_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_rule_versions_rule_id ON public.rule_versions (rule_id, version_number DESC);

-- ============================================================================
-- 5. scrape_targets, scrape_logs, scrape_dead_letter
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.scrape_targets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  url TEXT NOT NULL UNIQUE,
  esfera esfera_tipo NOT NULL DEFAULT 'Estadual',
  uf CHAR(2) NULL,
  fonte_tipo TEXT NOT NULL DEFAULT 'SEFAZ',
  ativo BOOLEAN NOT NULL DEFAULT true,
  ultima_execucao TIMESTAMPTZ NULL,
  ultimo_status TEXT NULL,
  layout_fingerprint TEXT NULL,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.scrape_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_id UUID NOT NULL REFERENCES public.scrape_targets(id) ON DELETE CASCADE,
  source_id UUID NULL REFERENCES public.legal_sources(id) ON DELETE SET NULL,
  status TEXT NOT NULL, -- success | unchanged | layout_changed | error | dead_lettered
  extracted_chars INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ NULL,
  error_message TEXT NULL,
  tentativa_numero INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_scrape_logs_target ON public.scrape_logs (target_id, started_at DESC);

CREATE TABLE IF NOT EXISTS public.scrape_dead_letter (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_id UUID NOT NULL UNIQUE REFERENCES public.scrape_targets(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  reason TEXT NOT NULL, -- e.g. 'PDF protegido', 'CAPTCHA', 'timeout repetido'
  last_error TEXT NULL,
  failure_count INTEGER NOT NULL DEFAULT 0,
  resolved BOOLEAN NOT NULL DEFAULT false,
  resolved_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 6. notification_events (webhook / email queue for reviewers)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.notification_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL, -- 'source_hash_changed' | 'layout_changed' | 'dead_letter'
  payload JSONB NOT NULL,
  delivered BOOLEAN NOT NULL DEFAULT false,
  delivered_at TIMESTAMPTZ NULL,
  error_message TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 7. Triggers & Append-Only / Audit Enforcement
-- ============================================================================
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_normative_rules_updated_at ON public.normative_rules;
CREATE TRIGGER trg_normative_rules_updated_at
  BEFORE UPDATE ON public.normative_rules
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_scrape_targets_updated_at ON public.scrape_targets;
CREATE TRIGGER trg_scrape_targets_updated_at
  BEFORE UPDATE ON public.scrape_targets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Prevent physical DELETE on legal_sources and normative_rules
CREATE OR REPLACE FUNCTION public.prevent_physical_delete()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Physical deletion is prohibited on % (append-only audit trail)', TG_TABLE_NAME;
END;
$$;

DROP TRIGGER IF EXISTS trg_no_delete_legal_sources ON public.legal_sources;
CREATE TRIGGER trg_no_delete_legal_sources
  BEFORE DELETE ON public.legal_sources
  FOR EACH ROW EXECUTE FUNCTION public.prevent_physical_delete();

DROP TRIGGER IF EXISTS trg_no_delete_normative_rules ON public.normative_rules;
CREATE TRIGGER trg_no_delete_normative_rules
  BEFORE DELETE ON public.normative_rules
  FOR EACH ROW EXECUTE FUNCTION public.prevent_physical_delete();

-- Automatically record rule_versions on INSERT or UPDATE of normative_rules
CREATE OR REPLACE FUNCTION public.record_rule_version()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  next_ver INTEGER;
  diff_obj JSONB := '{}'::jsonb;
BEGIN
  SELECT coalesce(MAX(version_number), 0) + 1 INTO next_ver
  FROM public.rule_versions
  WHERE rule_id = NEW.id;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.source_id IS DISTINCT FROM NEW.source_id THEN
      diff_obj := diff_obj || jsonb_build_object('source_id', jsonb_build_object('old', OLD.source_id, 'new', NEW.source_id));
    END IF;
    IF OLD.trecho_citado IS DISTINCT FROM NEW.trecho_citado THEN
      diff_obj := diff_obj || jsonb_build_object('trecho_citado', jsonb_build_object('old', OLD.trecho_citado, 'new', NEW.trecho_citado));
    END IF;
    IF OLD.confidence_score IS DISTINCT FROM NEW.confidence_score THEN
      diff_obj := diff_obj || jsonb_build_object('confidence_score', jsonb_build_object('old', OLD.confidence_score, 'new', NEW.confidence_score));
    END IF;
    IF OLD.status IS DISTINCT FROM NEW.status THEN
      diff_obj := diff_obj || jsonb_build_object('status', jsonb_build_object('old', OLD.status, 'new', NEW.status));
    END IF;
    IF OLD.rule_desc IS DISTINCT FROM NEW.rule_desc THEN
      diff_obj := diff_obj || jsonb_build_object('rule_desc', jsonb_build_object('old', OLD.rule_desc, 'new', NEW.rule_desc));
    END IF;
  END IF;

  INSERT INTO public.rule_versions (
    rule_id, version_number, source_id, trecho_citado, confidence_score, status, diff, changed_by
  ) VALUES (
    NEW.id, next_ver, NEW.source_id, NEW.trecho_citado, NEW.confidence_score, NEW.status, diff_obj, coalesce(auth.uid(), NEW.reviewed_by, NEW.created_by)
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_normative_rules_versioning ON public.normative_rules;
CREATE TRIGGER trg_normative_rules_versioning
  AFTER INSERT OR UPDATE ON public.normative_rules
  FOR EACH ROW EXECUTE FUNCTION public.record_rule_version();

-- Automatically mark linked normative_rules as precisa_revisao = true when legal_source becomes non-vigente
CREATE OR REPLACE FUNCTION public.flag_rules_on_source_change()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  IF (OLD.vigente = true AND NEW.vigente = false) OR (OLD.texto_hash IS DISTINCT FROM NEW.texto_hash) THEN
    UPDATE public.normative_rules
    SET precisa_revisao = true
    WHERE source_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_legal_sources_flag_rules ON public.legal_sources;
CREATE TRIGGER trg_legal_sources_flag_rules
  AFTER UPDATE ON public.legal_sources
  FOR EACH ROW EXECUTE FUNCTION public.flag_rules_on_source_change();

-- Storage bucket for original PDFs/HTMLs
INSERT INTO storage.buckets (id, name, public)
VALUES ('legal-sources', 'legal-sources', true)
ON CONFLICT (id) DO NOTHING;
