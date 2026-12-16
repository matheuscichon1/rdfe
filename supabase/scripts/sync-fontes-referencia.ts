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
//   node --experimental-strip-types sync-fontes-referencia.ts [--dry-run] [--only webmania] [--except cruzamento] [--limit N]
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createClient } from '@supabase/supabase-js';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import {
  parseFocusMunicipios,
  parseSvrsClassificacao,
  parseSvrsLocais,
  parseWebmaniaArticle,
  parseWebmaniaCollection,
  OOBJ_API,
  OOBJ_CATEGORIA_RAIZ,
  type OobjPost,
  parseOobjPost,
} from '../functions/_shared/fontes_referencia.ts';
import { portalFetch } from '../functions/_shared/nt_catalog.ts';
import {
  type CampoLeiaute,
  parseIdTagPairs,
  parseLayoutRows,
  parseNfseLeiaute,
  parseNfseRegras,
} from '../functions/_shared/leiaute_nt.ts';
import { type CampoFocus, type DicionarioCavok, montarCruzamento, type RegraCatalogo } from '../functions/_shared/cruzamento.ts';
import { readXlsx } from './xlsx_min.ts';

// pdf-parse/index.js roda um "modo debug" ao ser importado direto.
const pdfParse = createRequire(import.meta.url)('pdf-parse/lib/pdf-parse.js');

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const LIMIT = Number(args[args.indexOf('--limit') + 1]) || Infinity; // artigos WebMania por execução
const ONLY = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const EXCEPT = args.includes('--except') ? args[args.indexOf('--except') + 1].split(',') : [];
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
  oobj: 'https://oobj.com.br/bc/cat/legislacao-fiscal/',
  // Leiaute e regras (ID da NT → tag) e o cruzamento com Focus e CAVOK.
  leiaute_nfe: 'https://www.nfe.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=ndIjl+iEFdE=',
  nfse_regras: 'https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc#anexo-vi',
  cavok_dicionario: 'cavok://docs/data/cavok-campos.json',
  cruzamento: 'cavok://rejeicao_cruzamento',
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

// ---------------------------------------------------------------------------
// Oobj — Base de Conhecimento, "Legislação fiscal" (API REST do WordPress)
// ---------------------------------------------------------------------------
async function getJson(url: string): Promise<{ data: any; totalPaginas: number }> {
  const resp = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} em ${url}`);
  return { data: await resp.json(), totalPaginas: Number(resp.headers.get('x-wp-totalpages') || 1) };
}

async function syncOobj(): Promise<Resultado> {
  const r = vazio();
  const { data: subcats } = await getJson(`${OOBJ_API}/categories?parent=${OOBJ_CATEGORIA_RAIZ}&per_page=100&_fields=id,slug,count`);
  const cats = [OOBJ_CATEGORIA_RAIZ, ...(subcats as Array<{ id: number }>).map((c) => c.id)];
  const posts = new Map<string, OobjPost>();
  for (let pagina = 1, total = 1; pagina <= total; pagina++) {
    const res = await getJson(`${OOBJ_API}/posts?categories=${cats.join(',')}&per_page=100&page=${pagina}` +
      '&_fields=id,link,title,content,modified');
    total = res.totalPaginas;
    for (const p of res.data as OobjPost[]) posts.set(p.link, p);
    if (pagina < total) await sleep(DELAY_MS);
  }
  if (posts.size < 300) throw new Error(`só ${posts.size} artigos na categoria (a API mudou?)`);
  r.itens = posts.size;

  const atuais = new Map<string, { texto_hash: string; ativo: boolean }>();
  if (!DRY_RUN) {
    const { data, error } = await supabase!.from('rejeicoes_explicadas')
      .select('url, texto_hash, ativo').eq('fonte', 'oobj').range(0, 9999);
    if (error) throw new Error(`rejeicoes_explicadas: ${error.message}`);
    for (const row of data || []) atuais.set(row.url, row);
  }
  const agora = new Date().toISOString();
  const linhas: Array<Record<string, unknown>> = [];
  for (const [url, post] of posts) {
    const art = parseOobjPost(post);
    if (!art) {
      r.avisos.push(`sem conteúdo útil: ${url}`);
      continue;
    }
    const hash = sha256(JSON.stringify(art));
    const prev = atuais.get(url);
    if (prev && prev.texto_hash === hash && prev.ativo) {
      r.inalterados += 1;
      continue;
    }
    if (prev) r.alterados += 1;
    else r.novos += 1;
    if (DRY_RUN && r.novos <= 3) console.log(`   ${art.codigo_rejeicao ?? '-'} [${art.doc_type ?? '-'}] ${art.titulo.slice(0, 70)}`);
    linhas.push({ fonte: 'oobj', url, ...art, texto_hash: hash, ativo: true, coletado_em: agora, atualizado_em: agora });
  }
  if (!DRY_RUN) {
    for (let i = 0; i < linhas.length; i += 200) {
      const { error } = await supabase!.from('rejeicoes_explicadas').upsert(linhas.slice(i, i + 200), { onConflict: 'url' });
      if (error) throw new Error(`rejeicoes_explicadas: ${error.message}`);
    }
    const sumiram = [...atuais.entries()].filter(([url, v]) => v.ativo && !posts.has(url)).map(([url]) => url);
    if (sumiram.length) {
      await supabase!.from('rejeicoes_explicadas').update({ ativo: false }).in('url', sumiram);
      r.removidos = sumiram.length;
    }
  }
  if (r.avisos.length > 20) r.avisos = [...r.avisos.slice(0, 20), `… e mais ${r.avisos.length - 20}`];
  return r;
}

// ---------------------------------------------------------------------------
// Leiaute, regras da NFS-e Nacional, dicionário do CAVOK e cruzamento
// ---------------------------------------------------------------------------
const CAVOK_JSON = new URL('../../docs/data/cavok-campos.json', import.meta.url);
const TAGS_VERIFICADAS_JSON = new URL('../../docs/data/cavok-tags-verificadas.json', import.meta.url);

async function lerTudo<T>(tabela: string, colunas: string, filtro?: (q: any) => any): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    let q = supabase!.from(tabela).select(colunas);
    if (filtro) q = filtro(q);
    const { data, error } = await q.range(from, from + 999);
    if (error) throw new Error(`${tabela}: ${error.message}`);
    out.push(...((data || []) as T[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

async function gravarLeiaute(familia: string, campos: Array<CampoLeiaute & { fonte: string; fonte_url: string | null }>, r: Resultado) {
  r.itens = campos.length;
  if (DRY_RUN) return;
  const atuais = new Set((await lerTudo<{ id_campo: string }>('nt_leiaute_campos', 'id_campo', (q) => q.eq('familia', familia)))
    .map((x) => x.id_campo));
  const agora = new Date().toISOString();
  for (const c of campos) atuais.has(c.id_campo) ? r.inalterados++ : r.novos++;
  for (let i = 0; i < campos.length; i += 500) {
    const lote = campos.slice(i, i + 500).map((c) => ({ ...c, familia, atualizado_em: agora }));
    const { error } = await supabase!.from('nt_leiaute_campos').upsert(lote, { onConflict: 'familia,id_campo' });
    if (error) throw new Error(`nt_leiaute_campos: ${error.message}`);
  }
}

/** NF-e/NFC-e: MOC Anexo I (base) + campos novos das NTs + pares "tag/id" citados nas regras. */
async function syncLeiauteNfe(): Promise<Resultado> {
  const r = vazio();
  const lista = await (await portalFetch(URLS.leiaute_nfe)).text();
  const m = lista.match(/href="(exibirArquivo\.aspx\?conteudo=[^"]+)"[^>]*>\s*<span[^>]*>[^<]*Anexo I - Leiaute[^<]*</i);
  if (!m) throw new Error('Link do MOC Anexo I não encontrado (o portal mudou o layout?)');
  const pdfUrl = new URL(m[1].replace(/&amp;/g, '&'), 'https://www.nfe.fazenda.gov.br/portal/').toString();
  const resp = await portalFetch(pdfUrl, 180_000);
  if (!resp.ok) throw new Error(`MOC Anexo I: HTTP ${resp.status}`);
  const texto = (await pdfParse(Buffer.from(await resp.arrayBuffer()))).text as string;
  const campos = new Map<string, CampoLeiaute & { fonte: string; fonte_url: string | null }>();
  for (const c of parseLayoutRows(texto)) campos.set(c.id_campo, { ...c, fonte: 'moc', fonte_url: pdfUrl });
  if (campos.size < 300) r.avisos.push(`Só ${campos.size} campos lidos do MOC (esperado 500+): o PDF mudou?`);

  if (!DRY_RUN) {
    // Campos que o MOC ainda não tem (ex.: grupos da Reforma Tributária nas NTs).
    const nts = await lerTudo<{ url: string; texto_extraido: string }>('legal_sources', 'url, texto_extraido, data_publicacao',
      (q) => q.eq('tipo_fonte', 'Notas Técnicas').eq('vigente', true).contains('doc_types', ['nfe']).order('data_publicacao'));
    for (const nt of nts) {
      for (const c of parseLayoutRows(nt.texto_extraido || '')) {
        if (!campos.has(c.id_campo)) campos.set(c.id_campo, { ...c, fonte: 'nt', fonte_url: nt.url });
      }
    }
    const regras = await lerTudo<{ descricao_regra: string | null }>('rejection_code_catalog', 'descricao_regra',
      (q) => q.eq('vigente', true).in('doc_type', ['nfe', 'nfce']).not('descricao_regra', 'is', null));
    for (const rg of regras) {
      for (const p of parseIdTagPairs(rg.descricao_regra || '')) {
        if (!campos.has(p.id_campo)) {
          campos.set(p.id_campo, { id_campo: p.id_campo, tag: p.tag, ele: null, pai: null, tipo: null, ocorrencia: null,
            tamanho: null, descricao: null, fonte: 'regra', fonte_url: null });
        }
      }
    }
  }
  await gravarLeiaute('nfe', [...campos.values()], r);
  return r;
}

/** NFS-e Nacional: planilha Anexo VI mais recente (leiaute + regras com código E1234). */
async function syncNfseRegras(): Promise<Resultado> {
  const r = vazio();
  const pagina = await getHtml(URLS.nfse_regras.split('#')[0]);
  const links = [...pagina.matchAll(/href="([^"]*anexovi[^"]*\.xlsx)"/gi)]
    .map((x) => new URL(x[1], 'https://www.gov.br').toString())
    .filter((u) => /\/rtc\//i.test(u) && !/producao-restrita/i.test(u));
  const versao = (u: string) => (u.match(/v(\d+)-(\d+)(?:-(\d+))?/i) || []).slice(1).map((n) => Number(n || 0));
  const cmp = (a: number[], b: number[]) => (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]);
  const xlsxUrl = [...new Set(links)].sort((a, b) => cmp(versao(b), versao(a)))[0];
  if (!xlsxUrl) throw new Error('Planilha Anexo VI não encontrada na página RTC da NFS-e');
  const resp = await fetch(xlsxUrl, { headers: { 'User-Agent': UA } });
  if (!resp.ok) throw new Error(`Anexo VI: HTTP ${resp.status}`);
  const bytes = Buffer.from(await resp.arrayBuffer());
  const abas = readXlsx(bytes);
  const regras = abas.filter((a) => /^RN/i.test(a.nome)).flatMap((a) => parseNfseRegras(a.linhas));
  const leiaute = abas.filter((a) => /^LEIAUTE/i.test(a.nome)).flatMap((a) => parseNfseLeiaute(a.linhas));
  if (regras.length < 100) r.avisos.push(`Só ${regras.length} regras lidas do Anexo VI: a planilha mudou?`);
  await gravarLeiaute('nfse', leiaute.map((c) => ({ ...c, fonte: 'anexo_vi', fonte_url: xlsxUrl })), r);
  r.itens += regras.length;
  if (DRY_RUN) return r;

  // Regras: uma fonte em legal_sources por versão da planilha; versão nova aposenta a anterior.
  const texto = regras.map((g) => `${g.codigo_rejeicao} | ${g.caminho || ''}${g.tag || ''} | ${g.mensagem_oficial} | ${g.descricao_regra}`).join('\n');
  const hash = sha256(texto);
  const { data: atual } = await supabase!.from('legal_sources').select('id, texto_hash')
    .eq('codigo_documento', 'Anexo VI').eq('vigente', true).contains('doc_types', ['nfse']);
  if ((atual || []).some((a: any) => a.texto_hash === hash)) {
    r.inalterados += regras.length;
    return r;
  }
  const { data: src, error: srcErr } = await supabase!.from('legal_sources').insert({
    url: xlsxUrl,
    tipo_fonte: 'Notas Técnicas',
    esfera: 'Nacional',
    titulo: `NFS-e Nacional — Anexo VI: leiaute e regras de negócio (${xlsxUrl.split('/').pop()})`,
    orgao_emissor: 'Receita Federal / CGNFS-e',
    texto_extraido: texto,
    texto_hash: hash,
    coletado_por: 'fontes-referencia',
    status_validacao: 'nao_revisado',
    vigente: true,
    codigo_documento: 'Anexo VI',
    versao_documento: versao(xlsxUrl).join('.'),
    doc_types: ['nfse'],
    pii_review_status: 'clean',
  }).select('id').single();
  if (srcErr || !src) throw new Error(`legal_sources: ${srcErr?.message}`);
  const vistos = new Set<string>();
  const linhas = regras.filter((g) => {
    const k = `${g.codigo_rejeicao}|${g.descricao_regra}`;
    return !vistos.has(k) && vistos.add(k);
  }).map((g) => ({
    codigo_rejeicao: g.codigo_rejeicao,
    doc_type: 'nfse',
    mensagem_oficial: g.mensagem_oficial || g.descricao_regra.slice(0, 300),
    descricao_regra: g.descricao_regra || null,
    explicacao: g.descricao_regra ? g.descricao_regra.slice(0, 1000) : null,
    aplicacao: [g.aplicacao, g.efeito].filter(Boolean).join(' · ') || null,
    tag_xml: g.tag,
    caminho_xml: g.caminho,
    grupo_campo: g.caminho ? g.caminho.split('/').filter(Boolean).pop() : null,
    source_id: src.id,
    vigente: true,
  }));
  for (let i = 0; i < linhas.length; i += 500) {
    const { error } = await supabase!.from('rejection_code_catalog').insert(linhas.slice(i, i + 500));
    if (error) throw new Error(`rejection_code_catalog: ${error.message}`);
  }
  const antigos = (atual || []).map((a: any) => a.id);
  if (antigos.length) {
    await supabase!.from('legal_sources').update({ vigente: false, status_validacao: 'obsoleto' }).in('id', antigos);
    await supabase!.from('rejection_code_catalog').update({ vigente: false }).in('source_id', antigos);
  }
  r.novos += linhas.length;
  r.removidos += antigos.length;
  return r;
}

function lerDicionarioCavok(): DicionarioCavok {
  return JSON.parse(readFileSync(CAVOK_JSON, 'utf8'));
}

/** Copia o dicionário de campos do CAVOK (docs/data/cavok-campos.json) para o banco. */
async function syncCavokDicionario(): Promise<Resultado> {
  const r = vazio();
  const dic = lerDicionarioCavok();
  const linhas = dic.campos.flatMap((c) => c.tags.map((tag) => ({
    tela: c.tela, campo: c.campo, tag,
    rota: dic.telas[c.tela]?.rota || null, menu: dic.telas[c.tela]?.menu || null, confirmar: !!c.confirmar,
  })));
  r.itens = linhas.length;
  if (DRY_RUN) return r;
  const { error: delErr } = await supabase!.from('cavok_campos_tags').delete().neq('tela', '');
  if (delErr) throw new Error(`cavok_campos_tags: ${delErr.message}`);
  const { error } = await supabase!.from('cavok_campos_tags').insert(linhas);
  if (error) throw new Error(`cavok_campos_tags: ${error.message}`);
  r.novos = linhas.length;
  return r;
}

/** Rejeição → campo do XML → campo da Focus → tela/campo/rota do CAVOK. Refeito do zero a cada execução. */
async function syncCruzamento(): Promise<Resultado> {
  const r = vazio();
  if (DRY_RUN) {
    r.avisos.push('cruzamento precisa ler o banco; nada feito em --dry-run');
    return r;
  }
  const regras = await lerTudo<RegraCatalogo>('rejection_code_catalog',
    'codigo_rejeicao, doc_type, regra_validacao, descricao_regra, mensagem_oficial, tag_xml, caminho_xml', (q) => q.eq('vigente', true));
  const leiaute = new Map<string, Map<string, CampoLeiaute>>();
  for (const c of await lerTudo<CampoLeiaute & { familia: string }>('nt_leiaute_campos', '*')) {
    (leiaute.get(c.familia) || leiaute.set(c.familia, new Map()).get(c.familia)!).set(c.id_campo, c);
  }
  const focus = await lerTudo<CampoFocus>('focus_field_mapping',
    'id, doc_type, focus_field_path, xml_tag_equivalente, descricao, mapping_confidence', (q) => q.is('vigencia_fim', null));
  const linhas = montarCruzamento({ regras, leiaute, focus, cavok: lerDicionarioCavok(), verificadas: JSON.parse(readFileSync(TAGS_VERIFICADAS_JSON, 'utf8')) });
  r.itens = linhas.length;
  const { error: delErr } = await supabase!.from('rejeicao_cruzamento').delete().gte('id', 0);
  if (delErr) throw new Error(`rejeicao_cruzamento: ${delErr.message}`);
  for (let i = 0; i < linhas.length; i += 500) {
    const { error } = await supabase!.from('rejeicao_cruzamento').insert(linhas.slice(i, i + 500));
    if (error) throw new Error(`rejeicao_cruzamento: ${error.message}`);
  }
  r.novos = linhas.length;
  const codigos = regras.map((x) => x.codigo_rejeicao);
  r.avisos.push(`${new Set(linhas.map((l) => l.codigo_rejeicao)).size} de ${new Set(codigos).size} códigos com campo; ` +
    `${linhas.filter((l) => l.focus_field_path).length} linhas com campo Focus; ${linhas.filter((l) => l.cavok_rota).length} com tela do CAVOK`);

  // Códigos de rejeição em cada campo da Focus (o /v1/validate usa para apontar o campo suspeito).
  const porCampo = new Map<string, Set<string>>();
  for (const l of linhas) {
    if (l.focus_mapping_id) (porCampo.get(l.focus_mapping_id) || porCampo.set(l.focus_mapping_id, new Set()).get(l.focus_mapping_id)!).add(l.codigo_rejeicao);
  }
  const itens = [...porCampo].map(([id, cods]) => ({ id, codigos: [...cods] }));
  for (let i = 0; i < itens.length; i += 500) {
    const { error } = await supabase!.rpc('aplicar_codigos_focus', { p_itens: itens.slice(i, i + 500) });
    if (error) throw new Error(`aplicar_codigos_focus: ${error.message}`);
  }
  r.alterados = itens.length;
  return r;
}

// A ordem importa: o cruzamento usa o leiaute, as regras da NFS-e e o dicionário.
const FONTES: Record<Fonte, () => Promise<Resultado>> = {
  svrs_classificacao: syncSvrsClassificacao,
  svrs_locais: syncSvrsLocais,
  focus_municipios: syncFocusMunicipios,
  webmania: syncWebmania,
  oobj: syncOobj,
  leiaute_nfe: syncLeiauteNfe,
  nfse_regras: syncNfseRegras,
  cavok_dicionario: syncCavokDicionario,
  cruzamento: syncCruzamento,
};

async function registrar(fonte: Fonte, status: string, startedAt: string, r: Resultado | null, erro?: string) {
  if (DRY_RUN) return;
  const url = URLS[fonte];
  let { data: alvo } = await supabase!.from('scrape_targets').select('id, consecutive_failures').eq('url', url).maybeSingle();
  if (!alvo) {
    // Fonte nova sem alvo cadastrado em migration: cadastra na primeira execução.
    const { data: novo } = await supabase!.from('scrape_targets').insert({
      url, esfera: 'Nacional', fonte_tipo: `Referência: ${fonte}`, kind: 'referencia', ativo: true,
      metadata: { fonte, tabela: 'rejeicoes_explicadas' },
    }).select('id, consecutive_failures').maybeSingle();
    alvo = novo;
  }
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
  const escolhidas = (Object.keys(FONTES) as Fonte[]).filter((f) => (!ONLY || f === ONLY) && !EXCEPT.includes(f));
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
  // Uma fonte fora do ar não derruba as outras: avisa e só falha quando todas falharam.
  if (falhas) {
    console.log(`::warning::${falhas} fonte(s) com falha; as demais foram lidas.`);
    if (falhas === escolhidas.length) process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
