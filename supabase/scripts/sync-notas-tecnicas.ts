// Sincroniza as Notas Técnicas VIGENTES dos portais oficiais (NF-e/NFC-e,
// CT-e/CT-e OS/BP-e, MDF-e, NFS-e Nacional) com o Supabase:
//   - guarda o PDF no bucket privado 'legal-sources' (notas-tecnicas/...);
//   - cria a fonte em legal_sources (append-only) com título/número/versão;
//   - extrai as regras de validação (ex.: UB56-10 → Rejeição 1037) para
//     rejection_code_catalog;
//   - NT que saiu da lista de vigentes (nova versão publicada, revogada)
//     tem a fonte e as regras marcadas como não vigentes.
//
// Roda em Node (não em Edge Function): o portal NF-e só aceita suítes TLS
// 1.2 CBC, que o rustls do Deno não implementa. Ver README.md desta pasta.
//
// Uso:
//   NODE_EXTRA_CA_CERTS=certs/le-root-yr-by-x1.pem \
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
//   node --experimental-strip-types sync-notas-tecnicas.ts [--dry-run] [--limit N] [--only "NT 2025.002"]
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import {
  discoverNotasTecnicas,
  extractValidationRules,
  looksLikeHasCpf,
  portalFetch,
  selectVigentes,
  slugForStorage,
  type NtListing,
} from '../functions/_shared/nt_catalog.ts';

const require = createRequire(import.meta.url);
// pdf-parse/index.js roda um "modo debug" ao ser importado direto; o módulo
// interno é o mesmo que a edge function usa via npm:pdf-parse@1.1.1.
const pdfParse = require('pdf-parse/lib/pdf-parse.js');

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const LIMIT = Number(args[args.indexOf('--limit') + 1]) || Infinity;
const ONLY = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const DELAY_MS = 1500; // cortesia com os portais

// Portais lentos: timeouts generosos; atrás de proxy (HTTPS_PROXY) quando houver.
setGlobalDispatcher(new EnvHttpProxyAgent({
  connect: { timeout: 60_000 },
  headersTimeout: 120_000,
  bodyTimeout: 300_000,
}));

const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
if (!DRY_RUN && (!SUPABASE_URL || !SERVICE_KEY)) {
  console.error('Defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (ou use --dry-run).');
  process.exit(2);
}
const supabase = DRY_RUN ? null : createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const ORGAO: Record<string, string> = {
  nfe: 'Portal Nacional da NF-e (ENCAT/RFB)',
  cte: 'Portal Nacional do CT-e (ENCAT/RFB)',
  mdfe: 'Portal DF-e SVRS · MDF-e',
  nfse: 'NFS-e Nacional · SE/CGNFS-e (gov.br)',
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

async function downloadPdf(url: string): Promise<Uint8Array> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const resp = await portalFetch(url, 180_000);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const bytes = new Uint8Array(await resp.arrayBuffer());
      const head = new TextDecoder().decode(bytes.slice(0, 5));
      if (head !== '%PDF-') {
        throw new Error(`não é PDF (content-type ${resp.headers.get('content-type')}, início "${head}")`);
      }
      return bytes;
    } catch (err) {
      lastErr = err;
      if (String(err).includes('não é PDF')) break;
      await sleep(3000 * attempt);
    }
  }
  throw lastErr;
}

async function extractText(bytes: Uint8Array): Promise<string> {
  const res = await pdfParse(Buffer.from(bytes));
  // Postgres não aceita NUL em TEXT.
  return String(res.text || '').replace(/\u0000/g, '');
}

async function processListing(
  l: NtListing,
  existingByUrl: Map<string, { id: string; texto_hash: string }>,
): Promise<{ created: boolean; rules: number; sourceId?: string; chars: number }> {
  const bytes = await downloadPdf(l.url);
  const text = await extractText(bytes);
  if (text.trim().length < 200) throw new Error(`texto extraído muito curto (${text.length}) — PDF escaneado?`);
  const textoHash = sha256(text);
  const rules = extractValidationRules(text);

  if (DRY_RUN) {
    console.log(`   PDF ${(bytes.length / 1024).toFixed(0)} KB · texto ${text.length} · ${rules.length} regra(s) de validação`);
    rules.slice(0, 3).forEach((r) =>
      console.log(`     ${r.regra_validacao} ${r.modelos ?? ''} ${r.codigo_rejeicao} | ${r.mensagem_oficial.slice(0, 70)}`));
    return { created: false, rules: rules.length, chars: text.length };
  }

  const existing = existingByUrl.get(l.url);
  if (existing && existing.texto_hash === textoHash) return { created: false, rules: 0, chars: text.length };

  const path = slugForStorage(l, textoHash);
  const up = await supabase!.storage.from('legal-sources').upload(path, bytes, {
    contentType: 'application/pdf',
    upsert: true,
  });
  if (up.error) throw new Error(`upload: ${up.error.message}`);

  const { data: src, error: srcErr } = await supabase!
    .from('legal_sources')
    .insert({
      url: l.url,
      tipo_fonte: 'Notas Técnicas',
      esfera: 'Nacional',
      titulo: l.titulo,
      orgao_emissor: ORGAO[l.portal],
      texto_extraido: text,
      texto_hash: textoHash,
      data_publicacao: l.data_publicacao,
      coletado_por: 'nt-sync',
      arquivo_original_url: `${SUPABASE_URL}/storage/v1/object/legal-sources/${path}`,
      arquivo_bytes: bytes.length,
      status_validacao: 'nao_revisado',
      vigente: true,
      versao_anterior_id: existing?.id ?? null,
      codigo_documento: l.codigo_documento,
      versao_documento: l.versao_documento,
      doc_types: l.doc_types,
      descricao: l.descricao || null,
      // NT é documento público oficial; só vai para revisão LGPD humana se
      // houver algo com cara de CPF no texto.
      pii_review_status: looksLikeHasCpf(text) ? 'pending' : 'clean',
    })
    .select('id')
    .single();
  if (srcErr || !src) throw new Error(`legal_sources: ${srcErr?.message}`);

  if (rules.length > 0) {
    const rows = rules.flatMap((r) =>
      l.doc_types.map((docType) => ({
        codigo_rejeicao: r.codigo_rejeicao,
        doc_type: docType,
        mensagem_oficial: r.mensagem_oficial,
        regra_validacao: r.regra_validacao,
        modelos: r.modelos,
        aplicacao: r.aplicacao,
        descricao_regra: r.descricao_regra || null,
        explicacao: r.descricao_regra ? r.descricao_regra.slice(0, 1000) : null,
        source_id: src.id,
        vigente: true,
      })));
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await supabase!.from('rejection_code_catalog').insert(rows.slice(i, i + 500));
      if (error) throw new Error(`rejection_code_catalog: ${error.message}`);
    }
  }

  // Versão anterior da mesma URL (texto mudou): deixa de valer.
  if (existing) await retireSources([existing.id]);
  return { created: true, rules: rules.length, sourceId: src.id, chars: text.length };
}

async function retireSources(ids: string[]) {
  if (ids.length === 0) return;
  await supabase!.from('legal_sources').update({ vigente: false, status_validacao: 'obsoleto' }).in('id', ids);
  await supabase!.from('rejection_code_catalog').update({ vigente: false }).in('source_id', ids);
}

async function main() {
  const { listings, errors } = await discoverNotasTecnicas();
  for (const [portal, msg] of Object.entries(errors)) console.error(`! portal ${portal}: ${msg}`);
  let vigentes = selectVigentes(listings);
  if (ONLY) vigentes = vigentes.filter((l) => l.codigo_documento === ONLY || l.titulo.includes(ONLY));
  vigentes.sort((a, b) => (b.data_publicacao || '').localeCompare(a.data_publicacao || ''));
  console.log(`Descobertas ${listings.length} NTs; ${vigentes.length} vigentes selecionadas.`);

  const existingByUrl = new Map<string, { id: string; texto_hash: string }>();
  const targetIdByUrl = new Map<string, string>();
  if (!DRY_RUN) {
    const { data, error } = await supabase!
      .from('legal_sources')
      .select('id, url, texto_hash, vigente, created_at')
      .eq('coletado_por', 'nt-sync')
      .order('created_at', { ascending: true });
    if (error) throw new Error(error.message);
    for (const row of data || []) {
      if (row.vigente) existingByUrl.set(row.url, { id: row.id, texto_hash: row.texto_hash });
    }

    // Fila/estado da sincronização em scrape_targets (kind = 'nt_pdf').
    const targets = vigentes.map((l) => ({
      url: l.url,
      esfera: 'Nacional',
      fonte_tipo: 'Notas Técnicas',
      kind: 'nt_pdf',
      ativo: true,
      metadata: l,
    }));
    for (let i = 0; i < targets.length; i += 200) {
      const { data: tRows, error: tErr } = await supabase!
        .from('scrape_targets')
        .upsert(targets.slice(i, i + 200), { onConflict: 'url' })
        .select('id, url');
      if (tErr) throw new Error(`scrape_targets: ${tErr.message}`);
      for (const t of tRows || []) targetIdByUrl.set(t.url, t.id);
    }

    // Só aposenta o que sumiu da lista se TODOS os portais responderam.
    if (Object.keys(errors).length === 0 && !ONLY) {
      const vigentesUrls = new Set(vigentes.map((l) => l.url));
      const gone = [...existingByUrl.entries()].filter(([url]) => !vigentesUrls.has(url));
      if (gone.length) {
        console.log(`Aposentando ${gone.length} NT(s) que não estão mais vigentes.`);
        await retireSources(gone.map(([, v]) => v.id));
        await supabase!.from('scrape_targets').update({ ativo: false, ultimo_status: 'nao_vigente' })
          .in('url', gone.map(([url]) => url));
      }
    }
  }

  const summary = { novas: 0, inalteradas: 0, falhas: 0, regras: 0 };
  let processed = 0;
  for (const l of vigentes) {
    if (processed >= LIMIT) break;
    if (!DRY_RUN && existingByUrl.has(l.url)) {
      summary.inalteradas += 1;
      continue; // já baixada; mudanças de conteúdo chegam como nova URL/versão no portal
    }
    processed += 1;
    const label = `[${processed}/${Math.min(vigentes.length, LIMIT)}] ${l.titulo}`;
    const startedAt = new Date().toISOString();
    const targetId = targetIdByUrl.get(l.url);
    try {
      console.log(label);
      const r = await processListing(l, existingByUrl);
      if (r.created) summary.novas += 1;
      summary.regras += r.rules;
      if (!DRY_RUN) {
        console.log(`   ✓ ${r.rules} regra(s) de validação`);
        await supabase!.from('scrape_targets').update({
          ultima_execucao: new Date().toISOString(), ultimo_status: r.created ? 'success' : 'unchanged', consecutive_failures: 0,
        }).eq('url', l.url);
        if (targetId) {
          await supabase!.from('scrape_logs').insert({
            target_id: targetId, source_id: r.sourceId ?? null, status: r.created ? 'success' : 'unchanged',
            extracted_chars: r.chars, started_at: startedAt, finished_at: new Date().toISOString(),
          });
        }
      }
    } catch (err) {
      summary.falhas += 1;
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`   ✗ ${msg}`);
      if (!DRY_RUN) {
        await supabase!.from('scrape_targets').update({
          ultima_execucao: new Date().toISOString(), ultimo_status: 'error',
        }).eq('url', l.url);
        if (targetId) {
          await supabase!.from('scrape_logs').insert({
            target_id: targetId, status: 'error', extracted_chars: 0, error_message: `${l.titulo}: ${msg}`.slice(0, 2000),
            started_at: startedAt, finished_at: new Date().toISOString(),
          });
        }
      }
    }
    await sleep(DELAY_MS);
  }

  console.log('Resumo:', JSON.stringify(summary));
  // Uma NT ruim (PDF escaneado, portal fora) não pode deixar a coleta toda
  // vermelha toda semana: avisa e só falha quando nada foi lido.
  if (Object.keys(errors).length > 0) {
    console.log(`::warning::${summary.falhas} NT(s) com falha; as demais foram lidas.`);
    if (summary.novas + summary.inalteradas === 0) process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
