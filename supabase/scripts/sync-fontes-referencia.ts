// Sincroniza as bases de referência consultadas quando a validação acusa erro:
//   webmania           → rejeicoes_explicadas (motivo e solução por código)
//   svrs_classificacao → cff_classificacao_tributaria (cClassTrib IBS/CBS)
//   svrs_locais        → cff_locais_operacao (cIndOp)
//   focus_municipios   → nfse_municipios_integrados
// Os campos XML da Focus NFe ficam com a edge function sync-focus-docs.
//
// Roda em Node, como o sync-notas-tecnicas: o portal SVRS usa a cadeia nova do
// Let's Encrypt sem o certificado cruzado (certs/le-root-yr-by-x1.pem via
// NODE_EXTRA_CA_CERTS) e a coleção da WebMania tem ~400 artigos, mais do que
// cabe no tempo de uma edge function.
//
// Uso:
//   NODE_EXTRA_CA_CERTS=certs/le-root-yr-by-x1.pem \
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
//   node --experimental-strip-types sync-fontes-referencia.ts [--dry-run] [--only webmania] [--limit N]
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import {
  parseFocusMunicipios,
  parseSvrsClassificacao,
  parseSvrsLocais,
  parseWebmaniaArticle,
  parseWebmaniaCollection,
} from '../functions/_shared/fontes_referencia.ts';

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const LIMIT = Number(args[args.indexOf('--limit') + 1]) || Infinity; // artigos WebMania por execução
const ONLY = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const DELAY_MS = 1500; // cortesia com os sites entre requisições
const UA = 'CAVOK-Fiscal-Scraper/1.0 (+https://cavok.app)';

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

const URLS = {
  webmania: 'https://ajuda.webmania.com.br/pt-BR/collections/16303406-rejeicoes',
  svrs_classificacao: 'https://dfe-portal.svrs.rs.gov.br/CFF/ClassificacaoTributaria',
  svrs_locais: 'https://dfe-portal.svrs.rs.gov.br/CFF/TabelaIndicadoresDosLocaisDeOperacao',
  focus_municipios: 'https://focusnfe.com.br/guides/nfse/municipios-integrados/',
} as const;
type Fonte = keyof typeof URLS;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

async function getHtml(url: string): Promise<string> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const resp = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' } });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return new TextDecoder('utf-8').decode(new Uint8Array(await resp.arrayBuffer()));
    } catch (err) {
      lastErr = err;
      if (String(err).includes('HTTP 4')) break; // 403/404 não melhora tentando de novo
      await sleep(3000 * attempt);
    }
  }
  throw lastErr;
}

interface Resultado {
  itens: number;
  novos: number;
  alterados: number;
  inalterados: number;
  removidos: number;
  avisos: string[];
}
const vazio = (): Resultado => ({ itens: 0, novos: 0, alterados: 0, inalterados: 0, removidos: 0, avisos: [] });

/** Upsert em lotes de linhas com texto_hash, contando novas/alteradas. */
async function upsertComHash<T extends Record<string, unknown>>(
  tabela: string,
  chave: string,
  linhas: Array<T & { texto_hash: string }>,
  r: Resultado,
): Promise<Set<string>> {
  const atuais = new Map<string, string>();
  if (!DRY_RUN) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase!.from(tabela).select(`${chave}, texto_hash`).range(from, from + 999);
      if (error) throw new Error(`${tabela}: ${error.message}`);
      for (const row of data || []) atuais.set(String((row as any)[chave]), (row as any).texto_hash);
      if (!data || data.length < 1000) break;
    }
  }
  const mudaram = linhas.filter((l) => {
    const h = atuais.get(String(l[chave]));
    if (h === undefined) r.novos += 1;
    else if (h !== l.texto_hash) r.alterados += 1;
    else {
      r.inalterados += 1;
      return false;
    }
    return true;
  });
  if (!DRY_RUN) {
    const agora = new Date().toISOString();
    for (let i = 0; i < mudaram.length; i += 500) {
      const lote = mudaram.slice(i, i + 500).map((l) => ({ ...l, atualizado_em: agora }));
      const { error } = await supabase!.from(tabela).upsert(lote, { onConflict: chave });
      if (error) throw new Error(`${tabela}: ${error.message}`);
    }
  }
  return new Set(atuais.keys());
}

// ---------------------------------------------------------------------------
async function syncSvrsClassificacao(): Promise<Resultado> {
  const r = vazio();
  const rows = parseSvrsClassificacao(await getHtml(URLS.svrs_classificacao));
  if (rows.length < 50) throw new Error(`só ${rows.length} cClassTrib lidos (layout mudou?)`);
  r.itens = rows.length;
  await upsertComHash('cff_classificacao_tributaria', 'cclasstrib',
    rows.map((x) => ({ ...x, texto_hash: sha256(JSON.stringify(x)) })), r);

  // A validação offline usa supabase/functions/_shared/cclasstrib.json: avisa
  // quando a tabela oficial tem códigos que o JSON embutido não conhece.
  try {
    const local = JSON.parse(readFileSync(new URL('../functions/_shared/cclasstrib.json', import.meta.url), 'utf-8'));
    const conhecidos = new Set(
      (Array.isArray(local.cClassTrib) ? local.cClassTrib : Object.keys(local.cClassTrib || {}))
        .map((c: any) => String(typeof c === 'object' ? c.cClassTrib || c.codigo || c.CodClassTrib : c)),
    );
    const faltam = rows.map((x) => x.cclasstrib).filter((c) => !conhecidos.has(c));
    if (faltam.length) {
      r.avisos.push(`cclasstrib.json (${local.versao}) não tem ${faltam.length} código(s) da tabela SVRS: ${faltam.slice(0, 15).join(', ')}`);
    }
  } catch (err) {
    r.avisos.push(`não deu para comparar com cclasstrib.json: ${err instanceof Error ? err.message : err}`);
  }
  return r;
}

async function syncSvrsLocais(): Promise<Resultado> {
  const r = vazio();
  const rows = parseSvrsLocais(await getHtml(URLS.svrs_locais));
  if (rows.length < 10) throw new Error(`só ${rows.length} indicadores lidos (layout mudou?)`);
  r.itens = rows.length;
  await upsertComHash('cff_locais_operacao', 'codigo', rows.map((x) => ({ ...x, texto_hash: sha256(JSON.stringify(x)) })), r);
  return r;
}

async function syncFocusMunicipios(): Promise<Resultado> {
  const r = vazio();
  const rows = parseFocusMunicipios(await getHtml(URLS.focus_municipios));
  if (rows.length < 1000) throw new Error(`só ${rows.length} municípios lidos (layout mudou?)`);
  r.itens = rows.length;
  // Sem coluna de hash: compara os campos e grava tudo em lote (são ~4 mil linhas).
  if (!DRY_RUN) {
    const agora = new Date().toISOString();
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await supabase!.from('nfse_municipios_integrados')
        .upsert(rows.slice(i, i + 500).map((m) => ({ ...m, ativo: true, atualizado_em: agora })), { onConflict: 'codigo_ibge' });
      if (error) throw new Error(`nfse_municipios_integrados: ${error.message}`);
    }
    // Quem saiu da lista fica inativo (não apaga).
    const { data, error } = await supabase!.from('nfse_municipios_integrados')
      .update({ ativo: false }).eq('ativo', true).lt('atualizado_em', agora).select('codigo_ibge');
    if (error) throw new Error(`nfse_municipios_integrados: ${error.message}`);
    r.removidos = (data || []).length;
  }
  return r;
}

async function syncWebmania(): Promise<Resultado> {
  const r = vazio();
  const links = parseWebmaniaCollection(await getHtml(URLS.webmania));
  if (links.length < 100) throw new Error(`só ${links.length} artigos na coleção (layout mudou?)`);
  r.itens = links.length;

  const atuais = new Map<string, { texto_hash: string; coletado_em: string; ativo: boolean }>();
  if (!DRY_RUN) {
    const { data, error } = await supabase!.from('rejeicoes_explicadas')
      .select('url, texto_hash, coletado_em, ativo').eq('fonte', 'webmania').range(0, 9999);
    if (error) throw new Error(`rejeicoes_explicadas: ${error.message}`);
    for (const row of data || []) atuais.set(row.url, row);
  }
  // Novos primeiro, depois os coletados há mais tempo (o --limit divide o trabalho).
  const fila = [...links].sort((a, b) =>
    (atuais.get(a.url)?.coletado_em || '').localeCompare(atuais.get(b.url)?.coletado_em || ''));

  let feitos = 0;
  for (const link of fila) {
    if (feitos >= LIMIT) break;
    feitos += 1;
    try {
      const art = parseWebmaniaArticle(await getHtml(link.url));
      if (!art || (!art.motivo && !art.solucao)) {
        r.avisos.push(`sem motivo/solução: ${link.url}`);
        continue;
      }
      const hash = sha256(JSON.stringify(art));
      const prev = atuais.get(link.url);
      if (prev && prev.texto_hash === hash && prev.ativo) r.inalterados += 1;
      else if (prev) r.alterados += 1;
      else r.novos += 1;
      if (DRY_RUN) {
        if (feitos <= 3) console.log(`   ${art.codigo_rejeicao} [${art.doc_type ?? '-'}] ${art.titulo.slice(0, 70)}`);
      } else {
        const agora = new Date().toISOString();
        const { error } = await supabase!.from('rejeicoes_explicadas').upsert({
          fonte: 'webmania', url: link.url, ...art, texto_hash: hash, ativo: true,
          coletado_em: agora, ...(prev && prev.texto_hash === hash ? {} : { atualizado_em: agora }),
        }, { onConflict: 'url' });
        if (error) throw new Error(error.message);
      }
    } catch (err) {
      r.avisos.push(`${link.url}: ${err instanceof Error ? err.message : err}`);
    }
    await sleep(DELAY_MS);
  }

  // Artigo que sumiu da coleção deixa de aparecer (fica guardado).
  if (!DRY_RUN) {
    const vivos = new Set(links.map((l) => l.url));
    const sumiram = [...atuais.entries()].filter(([url, v]) => v.ativo && !vivos.has(url)).map(([url]) => url);
    if (sumiram.length) {
      await supabase!.from('rejeicoes_explicadas').update({ ativo: false }).in('url', sumiram);
      r.removidos = sumiram.length;
    }
  }
  if (r.avisos.length > 20) r.avisos = [...r.avisos.slice(0, 20), `… e mais ${r.avisos.length - 20}`];
  return r;
}

const FONTES: Record<Fonte, () => Promise<Resultado>> = {
  svrs_classificacao: syncSvrsClassificacao,
  svrs_locais: syncSvrsLocais,
  focus_municipios: syncFocusMunicipios,
  webmania: syncWebmania,
};

async function registrar(fonte: Fonte, status: string, startedAt: string, r: Resultado | null, erro?: string) {
  if (DRY_RUN) return;
  const url = URLS[fonte];
  const { data: alvo } = await supabase!.from('scrape_targets').select('id, consecutive_failures').eq('url', url).maybeSingle();
  if (!alvo) return;
  await supabase!.from('scrape_targets').update({
    ultima_execucao: new Date().toISOString(),
    ultimo_status: status,
    consecutive_failures: status === 'error' ? (alvo.consecutive_failures || 0) + 1 : 0,
  }).eq('id', alvo.id);
  await supabase!.from('scrape_logs').insert({
    target_id: alvo.id,
    status,
    extracted_chars: r ? r.itens : 0, // aqui: quantidade de itens lidos
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    error_message: (erro || (r && r.avisos.length ? r.avisos.join('\n') : '') || null)?.slice(0, 2000) || null,
  });
}

async function main() {
  const escolhidas = (Object.keys(FONTES) as Fonte[]).filter((f) => !ONLY || f === ONLY);
  if (escolhidas.length === 0) {
    console.error(`Fonte desconhecida: ${ONLY}. Use: ${Object.keys(FONTES).join(', ')}`);
    process.exit(2);
  }
  let falhas = 0;
  for (const fonte of escolhidas) {
    const startedAt = new Date().toISOString();
    console.log(`▸ ${fonte} (${URLS[fonte]})`);
    try {
      const r = await FONTES[fonte]();
      console.log(`   ✓ ${r.itens} itens · ${r.novos} novos · ${r.alterados} alterados · ${r.inalterados} iguais · ${r.removidos} removidos`);
      r.avisos.forEach((a) => console.log(`   ! ${a}`));
      await registrar(fonte, r.novos || r.alterados || r.removidos ? 'success' : 'unchanged', startedAt, r);
    } catch (err) {
      falhas += 1;
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`   ✗ ${msg}`);
      await registrar(fonte, 'error', startedAt, null, msg);
    }
  }
  if (falhas) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
