import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  computeConfidenceScore,
  extractNormativeRules,
} from '../_shared/normative_parser.ts';
import { sha256Hex } from '../_shared/pdf_extractor.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

async function getAuthContext(req: Request, supabaseUrl: string, anonKey: string) {
  const authHeader = req.headers.get('Authorization') || '';
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return { user: null, role: 'leitor', userClient };

  const { data: roleRow } = await userClient
    .from('user_roles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle();

  return { user, role: roleRow?.role || 'leitor', userClient };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const adminClient = createClient(supabaseUrl, serviceKey);

  const url = new URL(req.url);
  // Normalize path so it works both as /api-v1/v1/... and /v1/...
  const rawPath = url.pathname.replace(/^\/api-v1/, '');
  const path = rawPath.startsWith('/v1') ? rawPath : `/v1${rawPath}`;

  try {
    // 1. GET /v1/validate
    if (req.method === 'GET' && path === '/v1/validate') {
      const campo = url.searchParams.get('campo') || '';
      const docType = url.searchParams.get('doc_type') || 'nfe';
      const uf = url.searchParams.get('uf') || '';
      const historico = url.searchParams.get('historico') === 'true';

      if (!campo.trim()) {
        return jsonResponse({ error: 'Parâmetro "campo" é obrigatório.' }, 400);
      }

      let query = adminClient
        .from('normative_rules')
        .select(`
          id, field_label, correction_suggestion, trecho_citado, confidence_score,
          fonte, doc_type, uf, vigente, updated_at,
          legal_sources!inner (
            id, url, arquivo_original_url, data_publicacao, data_coletada, vigente, titulo
          )
        `)
        .eq('status', 'approved')
        .eq('vigente', true)
        .eq('doc_type', docType)
        .ilike('field_label', `%${campo.trim()}%`)
        .order('confidence_score', { ascending: false })
        .limit(1);

      if (uf) {
        query = query.or(`uf.eq.${uf.toUpperCase()},uf.is.null`);
      }

      const { data: rules, error } = await query;
      if (error) return jsonResponse({ error: error.message }, 500);
      if (!rules || rules.length === 0) {
        return jsonResponse({ found: false, campo, sugestao: null, base_legal: null });
      }

      const r = rules[0] as any;
      const src = r.legal_sources;
      const responseBody: Record<string, unknown> = {
        found: true,
        rule_id: r.id,
        campo: r.field_label,
        sugestao: r.correction_suggestion,
        base_legal: {
          fonte: r.fonte,
          trecho_citado: r.trecho_citado,
          url_original: src?.url || null,
          arquivo_armazenado: src?.arquivo_original_url || null,
          data_publicacao: src?.data_publicacao || null,
          data_coletada: src?.data_coletada || null,
          confidence_score: Number(r.confidence_score),
          vigente: Boolean(src?.vigente && r.vigente),
        },
      };

      if (historico) {
        const { data: versions } = await adminClient
          .from('rule_versions')
          .select('version_number, source_id, trecho_citado, confidence_score, status, diff, created_at')
          .eq('rule_id', r.id)
          .order('version_number', { ascending: false });
        responseBody.historico = versions || [];
      }

      return jsonResponse(responseBody);
    }

    // 2. GET /v1/rules
    if (req.method === 'GET' && path === '/v1/rules') {
      const esfera = url.searchParams.get('esfera');
      const uf = url.searchParams.get('uf');
      const fonteTipo = url.searchParams.get('fonte_tipo');
      const q = url.searchParams.get('q');
      const page = Math.max(1, Number(url.searchParams.get('page') || 1));
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 20)));
      const from = (page - 1) * limit;
      const to = from + limit - 1;

      const { userClient } = await getAuthContext(req, supabaseUrl, anonKey);
      let query = userClient
        .from('normative_rules')
        .select('*, legal_sources(url, arquivo_original_url, data_publicacao, data_coletada, vigente)', { count: 'exact' })
        .order('updated_at', { ascending: false })
        .range(from, to);

      if (esfera && esfera !== 'Todas') query = query.eq('esfera', esfera);
      if (uf && uf !== 'Todas') query = query.eq('uf', uf.toUpperCase());
      if (fonteTipo && fonteTipo !== 'Todos') query = query.eq('fonte_tipo', fonteTipo);
      if (q) {
        query = query.or(
          `field_label.ilike.%${q}%,fonte.ilike.%${q}%,rule_desc.ilike.%${q}%,codigo_rejeicao.ilike.%${q}%`,
        );
      }

      const { data, count, error } = await query;
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ data: data || [], page, limit, total: count || 0 });
    }

    // 3. GET /v1/rules/:id/history
    const historyMatch = path.match(/^\/v1\/rules\/([0-9a-fA-F-]+)\/history$/);
    if (req.method === 'GET' && historyMatch) {
      const ruleId = historyMatch[1];
      const { data, error } = await adminClient
        .from('rule_versions')
        .select('*')
        .eq('rule_id', ruleId)
        .order('version_number', { ascending: false });
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ rule_id: ruleId, versions: data || [] });
    }

    // 4. GET /v1/sources/search?q=
    if (req.method === 'GET' && path === '/v1/sources/search') {
      const q = (url.searchParams.get('q') || '').trim();
      if (!q) return jsonResponse({ error: 'Parâmetro "q" é obrigatório.' }, 400);

      const { data, error } = await adminClient
        .from('legal_sources')
        .select('id, url, tipo_fonte, esfera, uf, titulo, data_publicacao, data_coletada, vigente, status_validacao, arquivo_original_url')
        .textSearch('texto_tsv', q, { config: 'portuguese', type: 'websearch' })
        .limit(25);

      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ query: q, results: data || [] });
    }

    // 5. GET /v1/sources/:id
    const sourceMatch = path.match(/^\/v1\/sources\/([0-9a-fA-F-]+)$/);
    if (req.method === 'GET' && sourceMatch) {
      const sourceId = sourceMatch[1];
      const { data, error } = await adminClient
        .from('legal_sources')
        .select('*')
        .eq('id', sourceId)
        .single();
      if (error) return jsonResponse({ error: error.message }, 404);
      return jsonResponse(data);
    }

    // 6. POST /v1/rules/ingest (manual ingestion -> legal_source + pending_review rules)
    if (req.method === 'POST' && path === '/v1/rules/ingest') {
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      if (!user || !['revisor', 'admin'].includes(role)) {
        return jsonResponse({ error: 'Acesso restrito a revisor ou admin.' }, 403);
      }

      const body = await req.json();
      const { titulo, url: sourceUrl, tipo_fonte, esfera, uf, texto_extraido } = body;
      if (!titulo || !texto_extraido) {
        return jsonResponse({ error: 'Campos "titulo" e "texto_extraido" são obrigatórios.' }, 400);
      }

      const textoHash = await sha256Hex(texto_extraido);
      const { data: newSource, error: srcErr } = await adminClient
        .from('legal_sources')
        .insert({
          url: sourceUrl || `manual://${user.id}/${Date.now()}`,
          tipo_fonte: tipo_fonte || 'Legislações',
          esfera: esfera || 'Nacional',
          uf: uf || null,
          titulo,
          texto_extraido,
          texto_hash: textoHash,
          coletado_por: `manual:${user.id}`,
          status_validacao: 'nao_revisado',
          vigente: true,
        })
        .select('id')
        .single();

      if (srcErr || !newSource) {
        return jsonResponse({ error: srcErr?.message || 'Erro ao salvar fonte.' }, 500);
      }

      const confidence = computeConfidenceScore({
        isNativeText: true,
        text: texto_extraido,
        url: sourceUrl || '',
      });
      const rules = extractNormativeRules({
        sourceId: newSource.id,
        title: titulo,
        rawText: texto_extraido,
        confidenceScore: confidence,
        forcedEsfera: esfera,
        forcedFonteTipo: tipo_fonte,
      }).map((r) => ({ ...r, created_by: user.id }));

      const { data: insertedRules, error: ruleErr } = await adminClient
        .from('normative_rules')
        .insert(rules)
        .select('id, status, field_label, confidence_score');

      if (ruleErr) return jsonResponse({ error: ruleErr.message }, 500);
      return jsonResponse({ source_id: newSource.id, rules: insertedRules }, 201);
    }

    // 7. POST /v1/rules/:id/approve | /reject
    const reviewMatch = path.match(/^\/v1\/rules\/([0-9a-fA-F-]+)\/(approve|reject)$/);
    if (req.method === 'POST' && reviewMatch) {
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      if (!user || !['revisor', 'admin'].includes(role)) {
        return jsonResponse({ error: 'Acesso restrito a revisor ou admin.' }, 403);
      }

      const [, ruleId, action] = reviewMatch;
      const newStatus = action === 'approve' ? 'approved' : 'rejected';
      const { data, error } = await adminClient
        .from('normative_rules')
        .update({
          status: newStatus,
          precisa_revisao: false,
          reviewed_by: user.id,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', ruleId)
        .select('id, status, reviewed_at')
        .single();

      if (error) return jsonResponse({ error: error.message }, 400);
      return jsonResponse(data);
    }

    // 8. POST /v1/scrape/run (protected by auth)
    if (req.method === 'POST' && path === '/v1/scrape/run') {
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      if (!user || !['revisor', 'admin'].includes(role)) {
        return jsonResponse({ error: 'Autenticação necessária (revisor/admin).' }, 401);
      }
      const resp = await fetch(`${supabaseUrl}/functions/v1/scrape-normatives`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${serviceKey}` },
      });
      const result = await resp.json();
      return jsonResponse(result, resp.status);
    }

    // 9. GET /v1/scrape/status
    if (req.method === 'GET' && path === '/v1/scrape/status') {
      const { data: lastLog } = await adminClient
        .from('scrape_logs')
        .select('status, started_at, finished_at, extracted_chars')
        .order('started_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const { count: activeTargets } = await adminClient
        .from('scrape_targets')
        .select('id', { count: 'exact', head: true })
        .eq('ativo', true);

      return jsonResponse({
        status: lastLog?.status || 'idle',
        last_run: lastLog?.finished_at || lastLog?.started_at || null,
        active_targets: activeTargets || 0,
      });
    }

    // 10. GET /v1/admin/metrics
    if (req.method === 'GET' && path === '/v1/admin/metrics') {
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      if (!user || !['revisor', 'admin'].includes(role)) {
        return jsonResponse({ error: 'Acesso restrito a revisor ou admin.' }, 403);
      }

      const daysAgo7 = new Date(Date.now() - 7 * 86400_000).toISOString();
      const daysAgo90 = new Date(Date.now() - 90 * 86400_000).toISOString();

      const [{ count: pendingOld }, { count: staleSources }, { data: deadLetters }] =
        await Promise.all([
          adminClient
            .from('normative_rules')
            .select('id', { count: 'exact', head: true })
            .eq('status', 'pending_review')
            .lt('created_at', daysAgo7),
          adminClient
            .from('legal_sources')
            .select('id', { count: 'exact', head: true })
            .eq('vigente', true)
            .lt('data_coletada', daysAgo90),
          adminClient
            .from('scrape_dead_letter')
            .select('id, url, reason, failure_count, created_at')
            .eq('resolved', false),
        ]);

      return jsonResponse({
        pending_review_over_7_days: pendingOld || 0,
        stale_sources_over_90_days: staleSources || 0,
        dead_letter_items: deadLetters || [],
      });
    }

    return jsonResponse({ error: `Rota não encontrada: ${path}` }, 404);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Internal server error' },
      500,
    );
  }
});
