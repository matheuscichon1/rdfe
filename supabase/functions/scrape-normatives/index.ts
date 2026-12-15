import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.120.0';
import {
  classifyNormativeMetadata,
  computeConfidenceScore,
  detectRevocationLanguage,
  extractNormativeRules,
} from '../_shared/normative_parser.ts';
import { extractTaxTablesFromText } from '../_shared/tax_calculator.ts';
import {
  computeLayoutFingerprint,
  decodificarHtml,
  extractTextFromPdfBuffer,
  extrairTextoDeHtmlComLinhas,
  sha256Hex,
} from '../_shared/pdf_extractor.ts';
import { dispatchReviewerNotification } from '../_shared/notifications.ts';
import { rejectUnlessServiceRole } from '../_shared/internal_auth.ts';
import { looksLikeHasCpf } from '../_shared/nt_catalog.ts';

const MAX_CONSECUTIVE_FAILURES = 5;
const DOMAIN_COOLDOWN_MS = 3000;
// O Edge Function tem limite de tempo: para de pegar alvos novos depois disto
// e devolve "pendentes" para quem chamou rodar de novo.
const ORCAMENTO_MS = 100_000;
// Uma lei inteira vira centenas de linhas com "art."; acima disto as regras
// derivadas só enchem a fila de revisão.
const MAX_REGRAS_POR_FONTE = 20;
const TIPOS_SEM_REGRAS = new Set(['Legislações', 'Convênios']);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

Deno.serve(async (req) => {
  if (req.method !== 'POST' && req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const denied = rejectUnlessServiceRole(req, serviceRoleKey);
  if (denied) return denied;
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  const params = new URL(req.url).searchParams;
  const limite = Math.min(50, Math.max(1, Number(params.get('limite')) || 50));
  // "antes": só alvos que não rodaram desde esse instante (o laço do workflow
  // passa a hora em que começou, para não repetir o que já fez).
  const antes = params.get('antes');
  const inicio = Date.now();
  let consulta = supabase
    .from('scrape_targets')
    .select('*')
    .eq('ativo', true)
    .eq('kind', 'page'); // PDFs de NT ('nt_pdf') são do sync-notas-tecnicas (Node)
  if (antes && !Number.isNaN(Date.parse(antes))) {
    consulta = consulta.or(`ultima_execucao.is.null,ultima_execucao.lt.${new Date(antes).toISOString()}`);
  }
  const { data: targets, error: targetsErr } = await consulta
    .order('ultima_execucao', { ascending: true, nullsFirst: true })
    .limit(limite);

  if (targetsErr) {
    return new Response(JSON.stringify({ error: targetsErr.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const lastDomainHit = new Map<string, number>();
  const summary = {
    processed: 0,
    created: 0,
    unchanged: 0,
    layout_changed: 0,
    failed: 0,
    dead_lettered: 0,
    pendentes: 0,
    regras_criadas: 0,
  };

  for (const target of targets || []) {
    if (Date.now() - inicio > ORCAMENTO_MS) { summary.pendentes += 1; continue; }
    summary.processed += 1;
    const startedAt = new Date().toISOString();
    const attemptNumber = (target.consecutive_failures || 0) + 1;

    try {
      const hostname = new URL(target.url).hostname;
      const prevHit = lastDomainHit.get(hostname) || 0;
      const elapsed = Date.now() - prevHit;
      if (elapsed < DOMAIN_COOLDOWN_MS) {
        await sleep(DOMAIN_COOLDOWN_MS - elapsed);
      }
      lastDomainHit.set(hostname, Date.now());

      const controller = new AbortController();
      // O CONFAZ demora a responder fora do Brasil.
      const timeoutId = setTimeout(() => controller.abort(), 45000);
      const resp = await fetch(target.url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; CAVOK-Fiscal-Scraper/1.1; +https://cavok.app)',
          'Accept': 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8',
          'Accept-Language': 'pt-BR,pt;q=0.9',
        },
      });
      clearTimeout(timeoutId);

      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
      }

      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      const rawBytes = new Uint8Array(await resp.arrayBuffer());
      const isPdf =
        contentType.includes('application/pdf') ||
        target.url.toLowerCase().endsWith('.pdf');

      let extractedText = '';
      let isNativeText = true;
      let newFingerprint: string | null = null;

      if (isPdf) {
        const pdfRes = await extractTextFromPdfBuffer(rawBytes);
        extractedText = pdfRes.text;
        isNativeText = pdfRes.isNativeText;
      } else {
        const html = decodificarHtml(rawBytes, contentType);
        newFingerprint = await computeLayoutFingerprint(html);
        extractedText = extrairTextoDeHtmlComLinhas(html);

        if (
          target.layout_fingerprint &&
          target.layout_fingerprint !== newFingerprint
        ) {
          summary.layout_changed += 1;
          await dispatchReviewerNotification(supabase, 'layout_changed', {
            target_id: target.id,
            url: target.url,
            old_fingerprint: target.layout_fingerprint,
            new_fingerprint: newFingerprint,
          });
        }
      }

      // Matches pdf_extractor.ts's own >= 40 chars threshold for isNativeText.
      // With the previous "< 20" here, text between 20-39 chars (already
      // flagged isNativeText:false, i.e. "basically empty") would still pass
      // through and get parsed into near-empty, low-quality normative rules.
      if (!extractedText || extractedText.length < 40) {
        throw new Error('Extracted text is empty or too short');
      }

      const textoHash = await sha256Hex(extractedText);

      // Check latest version for this URL
      const { data: latestSource } = await supabase
        .from('legal_sources')
        .select('id, texto_hash, vigente')
        .eq('url', target.url)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (latestSource && latestSource.texto_hash === textoHash) {
        summary.unchanged += 1;
        await supabase
          .from('scrape_targets')
          .update({
            ultima_execucao: new Date().toISOString(),
            ultimo_status: 'unchanged',
            consecutive_failures: 0,
            layout_fingerprint: newFingerprint ?? target.layout_fingerprint,
          })
          .eq('id', target.id);

        await supabase.from('scrape_logs').insert({
          target_id: target.id,
          source_id: latestSource.id,
          status: 'unchanged',
          extracted_chars: extractedText.length,
          started_at: startedAt,
          finished_at: new Date().toISOString(),
          tentativa_numero: attemptNumber,
        });
        continue;
      }

      // Upload original file to Supabase Storage
      const ext = isPdf ? 'pdf' : 'html';
      const storagePath = `${target.uf || 'BR'}/${Date.now()}_${textoHash.slice(0, 12)}.${ext}`;
      await supabase.storage
        .from('legal-sources')
        .upload(storagePath, rawBytes, {
          contentType: isPdf ? 'application/pdf' : 'text/html',
          upsert: false,
        });
      const { data: pubUrl } = supabase.storage
        .from('legal-sources')
        .getPublicUrl(storagePath);

      const meta = classifyNormativeMetadata(
        target.fonte_tipo,
        extractedText,
        target.esfera,
        target.fonte_tipo,
      );
      const confidence = computeConfidenceScore({
        isNativeText,
        text: extractedText,
        url: target.url,
      });

      // Insert new append-only legal_source
      const { data: newSource, error: insertSourceErr } = await supabase
        .from('legal_sources')
        .insert({
          url: target.url,
          tipo_fonte: meta.fonteTipo,
          esfera: meta.esfera,
          uf: target.uf || meta.uf || null,
          titulo: target.metadata?.titulo || `${meta.fonteTipo} ${target.uf || 'BR'} (${new Date().toISOString().slice(0, 10)})`,
          codigo_documento: target.metadata?.codigo || null,
          descricao: target.metadata?.descricao || null,
          // doc_types é NOT NULL com valor padrão: só vai quando o alvo define.
          ...(Array.isArray(target.metadata?.doc_types) ? { doc_types: target.metadata.doc_types } : {}),
          orgao_emissor: target.metadata?.orgao || (target.uf ? `SEFAZ-${target.uf}` : 'CONFAZ/RFB'),
          texto_extraido: extractedText,
          texto_hash: textoHash,
          data_coletada: new Date().toISOString(),
          coletado_por: 'scraper',
          arquivo_original_url: pubUrl?.publicUrl || null,
          status_validacao: 'nao_revisado',
          vigente: true,
          versao_anterior_id: latestSource?.id || null,
          // Mesma regra do sync-notas-tecnicas e do sync-focus-docs: sem CPF
          // no texto, a fonte já fica visível para todos; com CPF, espera revisão.
          pii_review_status: looksLikeHasCpf(extractedText) ? 'pending' : 'clean',
        })
        .select('id')
        .single();

      if (insertSourceErr || !newSource) {
        throw new Error(insertSourceErr?.message || 'Failed to insert legal_source');
      }

      // If previous version existed and hash changed, mark linked rules for review & notify
      if (latestSource) {
        await supabase
          .from('normative_rules')
          .update({ precisa_revisao: true })
          .eq('source_id', latestSource.id);

        const revocation = detectRevocationLanguage(extractedText);
        if (revocation.revokes) {
          await supabase
            .from('legal_sources')
            .update({
              vigente: false,
              status_validacao: 'obsoleto',
              revogado_por_source_id: newSource.id,
            })
            .eq('id', latestSource.id);
        }

        await dispatchReviewerNotification(supabase, 'source_hash_changed', {
          target_id: target.id,
          url: target.url,
          old_source_id: latestSource.id,
          new_source_id: newSource.id,
          revoked_previous: revocation.revokes,
        });
      }

      // Legislação e convênios entram só como fonte para consulta (trechos).
      // O extrator de regras procura "rejeição NNN"; num texto de lei ele
      // tomava números de artigo e palavras soltas por códigos de rejeição.
      const derivedRules = TIPOS_SEM_REGRAS.has(meta.fonteTipo) ? [] : extractNormativeRules({
        sourceId: newSource.id,
        title: `${meta.fonteTipo} ${target.uf || 'BR'}`,
        rawText: extractedText,
        confidenceScore: confidence,
        forcedEsfera: meta.esfera,
        forcedFonteTipo: meta.fonteTipo,
      });

      if (derivedRules.length > 0) {
        const { error: regrasErr } = await supabase.from('normative_rules').insert(derivedRules.slice(0, MAX_REGRAS_POR_FONTE));
        if (regrasErr) console.warn(`normative_rules: não salvou as regras de ${target.url}: ${regrasErr.message}`);
        else summary.regras_criadas += Math.min(derivedRules.length, MAX_REGRAS_POR_FONTE);
      }

      const extractedTaxParams = extractTaxTablesFromText({
        sourceId: newSource.id,
        text: extractedText,
        esfera: meta.esfera,
        uf: target.uf || meta.uf || null,
      });
      if (extractedTaxParams.length > 0) {
        const { error: taxErr } = await supabase.from('tax_parameters').insert(extractedTaxParams);
        if (taxErr) console.warn(`tax_parameters: não salvou: ${taxErr.message}`);
      }

      summary.created += 1;
      await supabase
        .from('scrape_targets')
        .update({
          ultima_execucao: new Date().toISOString(),
          ultimo_status: 'success',
          consecutive_failures: 0,
          layout_fingerprint: newFingerprint ?? target.layout_fingerprint,
        })
        .eq('id', target.id);

      await supabase.from('scrape_logs').insert({
        target_id: target.id,
        source_id: newSource.id,
        status: 'success',
        extracted_chars: extractedText.length,
        started_at: startedAt,
        finished_at: new Date().toISOString(),
        tentativa_numero: attemptNumber,
      });
    } catch (err) {
      summary.failed += 1;
      const errMsg = err instanceof Error ? err.message : String(err);
      const nextFailures = (target.consecutive_failures || 0) + 1;
      const shouldDeadLetter = nextFailures >= MAX_CONSECUTIVE_FAILURES;

      await supabase
        .from('scrape_targets')
        .update({
          ultima_execucao: new Date().toISOString(),
          ultimo_status: shouldDeadLetter ? 'dead_lettered' : 'error',
          consecutive_failures: nextFailures,
          ativo: !shouldDeadLetter,
        })
        .eq('id', target.id);

      if (shouldDeadLetter) {
        summary.dead_lettered += 1;
        await supabase.from('scrape_dead_letter').upsert(
          {
            target_id: target.id,
            url: target.url,
            reason: errMsg.slice(0, 120),
            last_error: errMsg,
            failure_count: nextFailures,
            resolved: false,
          },
          { onConflict: 'target_id' },
        );
        await dispatchReviewerNotification(supabase, 'dead_letter', {
          target_id: target.id,
          url: target.url,
          failure_count: nextFailures,
          last_error: errMsg,
        });
      }

      await supabase.from('scrape_logs').insert({
        target_id: target.id,
        status: shouldDeadLetter ? 'dead_lettered' : 'error',
        extracted_chars: 0,
        started_at: startedAt,
        finished_at: new Date().toISOString(),
        error_message: errMsg,
        tentativa_numero: attemptNumber,
      });
    }
  }

  return new Response(JSON.stringify({ ok: true, summary }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
