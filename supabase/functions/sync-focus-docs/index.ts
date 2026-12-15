import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.120.0';
import { parseFocusCamposHtml } from '../_shared/fontes_referencia.ts';
import { looksLikeHasCpf } from '../_shared/nt_catalog.ts';
import { extrairTextoDeHtmlComLinhas, sha256Hex } from '../_shared/pdf_extractor.ts';
import { dispatchReviewerNotification } from '../_shared/notifications.ts';
import { rejectUnlessServiceRole } from '../_shared/internal_auth.ts';

// Páginas da Focus NFe. As de campos (campos.focusnfe.com.br) trazem, para
// cada campo da API, a tag XML equivalente, o tipo, se é obrigatório e a
// descrição; viram propostas em focus_field_mapping (pendentes de revisão).
// As .md (doc.focusnfe.com.br) entram só como fonte de referência na base
// (o parser de Markdown em markdown-parser.ts continua disponível para guias
// com tabelas de campos).
// URLs conferidas em 14/12/2026 (as antigas, NFeXML.html etc., davam 403).
interface FocusDocTarget {
  key: string;
  url: string;
  doc_types: string[]; // tipos de documento que a página descreve
  kind: 'campos' | 'md';
}

export const FOCUS_DOC_TARGETS: FocusDocTarget[] = [
  { key: 'nfe', url: 'https://campos.focusnfe.com.br/nfe/NotaFiscalXML.html', doc_types: ['nfe', 'nfce'], kind: 'campos' },
  { key: 'nfse', url: 'https://campos.focusnfe.com.br/nfse_nacional/EmissaoDPSXml.html', doc_types: ['nfse'], kind: 'campos' },
  { key: 'cte', url: 'https://campos.focusnfe.com.br/cte_cteos/ConhecimentoTransporteXML.html', doc_types: ['cte', 'cteos'], kind: 'campos' },
  { key: 'mdfe', url: 'https://campos.focusnfe.com.br/mdfe/MDFeXML.html', doc_types: ['mdfe'], kind: 'campos' },
  { key: 'geral', url: 'https://doc.focusnfe.com.br/reference/introducao.md', doc_types: [], kind: 'md' },
  { key: 'nfe', url: 'https://doc.focusnfe.com.br/docs/nf-e-modelo-55-guia-de-integracao.md', doc_types: ['nfe'], kind: 'md' },
  { key: 'nfe', url: 'https://doc.focusnfe.com.br/docs/nfc-e-modelo-65.md', doc_types: ['nfce'], kind: 'md' },
  { key: 'nfse', url: 'https://doc.focusnfe.com.br/docs/nfs-e.md', doc_types: ['nfse'], kind: 'md' },
  { key: 'cte', url: 'https://doc.focusnfe.com.br/reference/ctecteos.md', doc_types: ['cte', 'cteos'], kind: 'md' },
  { key: 'mdfe', url: 'https://doc.focusnfe.com.br/reference/mdfe.md', doc_types: ['mdfe'], kind: 'md' },
];

// Primeira versão de um campo vale para notas antigas também (a validação
// filtra por data de emissão); versões seguintes começam no dia da mudança.
const PRIMEIRA_VIGENCIA = '2000-01-01';

interface ParsedField {
  focus_field_path: string;
  xml_tag_equivalente: string | null;
  descricao: string;
  obrigatorio: boolean;
  rejection_codes: string[];
  mapping_confidence: number;
}

export function parseTarget(target: FocusDocTarget, raw: string): ParsedField[] {
  if (target.kind === 'campos') {
    return parseFocusCamposHtml(raw).map((c) => ({
      focus_field_path: c.focus_field_path,
      xml_tag_equivalente: c.xml_tag_equivalente,
      descricao: [c.tipo, c.reforma_tributaria ? 'Reforma tributária.' : null, c.descricao].filter(Boolean).join(' · '),
      obrigatorio: c.obrigatorio,
      rejection_codes: c.rejection_codes,
      mapping_confidence: c.xml_tag_equivalente ? 0.95 : 0.6,
    }));
  }
  // As .md são páginas de visão geral: entram só como fonte de referência,
  // para não disputar com os campos das páginas de campos.
  return [];
}

/** Grava as propostas de um tipo de documento em lote (versões temporais). */
async function upsertMappings(
  supabase: SupabaseClient,
  docType: string,
  fields: ParsedField[],
  sourceId: string,
): Promise<number> {
  const { data: active, error } = await supabase
    .from('focus_field_mapping')
    .select('id, focus_field_path, xml_tag_equivalente, descricao, obrigatorio')
    .eq('doc_type', docType)
    .is('vigencia_fim', null)
    .range(0, 9999);
  if (error) throw new Error(`focus_field_mapping: ${error.message}`);
  const byPath = new Map((active || []).map((r: any) => [r.focus_field_path, r]));
  const today = new Date().toISOString().slice(0, 10);

  const toClose: string[] = [];
  const toInsert: Record<string, unknown>[] = [];
  for (const f of fields) {
    const prev: any = byPath.get(f.focus_field_path);
    if (prev) {
      const changed =
        prev.xml_tag_equivalente !== f.xml_tag_equivalente ||
        prev.descricao !== f.descricao ||
        prev.obrigatorio !== f.obrigatorio;
      if (!changed) continue;
      toClose.push(prev.id);
    }
    toInsert.push({
      doc_type: docType,
      focus_field_path: f.focus_field_path,
      xml_tag_equivalente: f.xml_tag_equivalente,
      descricao: f.descricao,
      obrigatorio: f.obrigatorio,
      rejection_codes_relacionados: f.rejection_codes,
      documentation_source_id: sourceId,
      mapping_confidence: f.mapping_confidence,
      vigencia_inicio: prev ? today : PRIMEIRA_VIGENCIA,
      vigencia_fim: null,
      versao_anterior_id: prev?.id || null,
      precisa_revisao: true,
      status: 'pending_review',
    });
  }

  for (let i = 0; i < toClose.length; i += 200) {
    const { error: e } = await supabase
      .from('focus_field_mapping')
      .update({ vigencia_fim: today })
      .in('id', toClose.slice(i, i + 200));
    if (e) throw new Error(`fechar versões: ${e.message}`);
  }
  for (let i = 0; i < toInsert.length; i += 500) {
    const { error: e } = await supabase.from('focus_field_mapping').insert(toInsert.slice(i, i + 500));
    if (e) throw new Error(`inserir campos: ${e.message}`);
  }
  return toInsert.length;
}

async function logRun(
  supabase: SupabaseClient,
  url: string,
  status: string,
  startedAt: string,
  extra: { source_id?: string | null; chars?: number; error?: string } = {},
) {
  const { data: t } = await supabase
    .from('scrape_targets')
    .upsert(
      { url, esfera: 'Nacional', fonte_tipo: 'Documentação Focus NFe', kind: 'referencia', ativo: true,
        ultima_execucao: new Date().toISOString(), ultimo_status: status,
        metadata: { fonte: 'focus_docs', tabela: 'focus_field_mapping' } },
      { onConflict: 'url' },
    )
    .select('id')
    .single();
  if (!t) return;
  await supabase.from('scrape_logs').insert({
    target_id: t.id,
    source_id: extra.source_id ?? null,
    status,
    extracted_chars: extra.chars ?? 0,
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    error_message: extra.error ? extra.error.slice(0, 2000) : null,
  });
}

Deno.serve(async (req) => {
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const denied = rejectUnlessServiceRole(req, serviceRoleKey);
  if (denied) return denied;
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, serviceRoleKey);

  // ?alvo=nfe|nfse|cte|mdfe|geral roda só as páginas daquele grupo (cabe no
  // tempo limite da função); sem parâmetro, roda todas.
  const alvo = new URL(req.url).searchParams.get('alvo');
  const targets = FOCUS_DOC_TARGETS.filter((t) => !alvo || t.key === alvo);
  const summary = { synced: 0, unchanged: 0, updated_sources: 0, proposed_mappings: 0, errors: 0, detalhes: [] as string[] };

  for (const target of targets) {
    const startedAt = new Date().toISOString();
    try {
      const resp = await fetch(target.url, { headers: { 'User-Agent': 'CAVOK-FocusDocs-Sync/1.0' } });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const raw = await resp.text();
      // Uma linha por parágrafo: numa linha só a página virava um trecho gigante
      // que dominava a busca da base.
      const cleanText = target.kind === 'campos' ? extrairTextoDeHtmlComLinhas(raw) : raw;
      const hash = await sha256Hex(cleanText);

      const { data: prev } = await supabase
        .from('legal_sources')
        .select('id, texto_hash')
        .eq('url', target.url)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (prev && prev.texto_hash === hash) {
        summary.unchanged += 1;
        await logRun(supabase, target.url, 'unchanged', startedAt, { source_id: prev.id, chars: cleanText.length });
        continue;
      }

      const fields = parseTarget(target, raw);
      if (target.kind === 'campos' && fields.length === 0) {
        throw new Error('nenhum campo encontrado (layout da página mudou?)');
      }

      const { data: newSource, error: srcErr } = await supabase
        .from('legal_sources')
        .insert({
          url: target.url,
          tipo_fonte: 'Documentação Focus NFe',
          esfera: 'Nacional',
          titulo: `Focus NFe (${target.doc_types.map((d) => d.toUpperCase()).join('/') || 'API'}) - ${target.url.split('/').pop()}`,
          orgao_emissor: 'Focus NFe',
          texto_extraido: cleanText,
          texto_hash: hash,
          coletado_por: 'scraper',
          status_validacao: 'nao_revisado',
          vigente: true,
          versao_anterior_id: prev?.id || null,
          doc_types: target.doc_types,
          pii_review_status: looksLikeHasCpf(cleanText) ? 'pending' : 'clean',
        })
        .select('id')
        .single();
      if (srcErr || !newSource) throw new Error(`legal_sources: ${srcErr?.message}`);
      summary.updated_sources += 1;

      if (prev) {
        await supabase.from('legal_sources').update({ vigente: false }).eq('id', prev.id);
        await dispatchReviewerNotification(supabase, 'source_hash_changed', {
          doc_type: target.doc_types.join(','),
          url: target.url,
          old_source_id: prev.id,
          new_source_id: newSource.id,
        });
      }

      for (const docType of fields.length ? target.doc_types : []) {
        summary.proposed_mappings += await upsertMappings(supabase, docType, fields, newSource.id);
      }
      summary.synced += 1;
      await logRun(supabase, target.url, 'success', startedAt, { source_id: newSource.id, chars: cleanText.length });
    } catch (err) {
      summary.errors += 1;
      const msg = err instanceof Error ? err.message : String(err);
      summary.detalhes.push(`${target.url}: ${msg}`);
      await logRun(supabase, target.url, 'error', startedAt, { error: msg });
    }
  }

  return new Response(JSON.stringify({ ok: summary.errors === 0, summary }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
