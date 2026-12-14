// Catálogo de Notas Técnicas dos portais oficiais de DF-e.
//
// Usado pela edge function sync-notas-tecnicas (rotina contínua) e pelo
// script supabase/scripts/sync_notas_tecnicas.ts (carga inicial em lote).
// Funções puras (parse*) são testadas em nt_catalog.test.ts.

export type NtPortal = 'nfe' | 'cte' | 'mdfe' | 'nfse';

export interface NtListing {
  portal: NtPortal;
  url: string;
  titulo: string;
  descricao: string;
  vigente: boolean;
  secao: string | null;
  codigo_documento: string | null; // 'NT 2025.002'
  versao_documento: string | null; // '1.61'
  data_publicacao: string | null; // 'YYYY-MM-DD'
  doc_types: string[];
}

export interface NtValidationRule {
  regra_validacao: string | null; // 'UB56-10'
  modelos: string | null; // '55/65'
  descricao_regra: string;
  aplicacao: string | null; // 'Obrig.' | 'Facult.'
  codigo_rejeicao: string; // '1037'
  mensagem_oficial: string; // 'Rejeição: Alíquota da CBS inválida [nItem: 999]'
}

export const NT_PORTALS: Record<NtPortal, { listUrl: string; baseUrl: string; defaultDocTypes: string[] }> = {
  nfe: {
    listUrl: 'https://www.nfe.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=04BIflQt1aY=',
    baseUrl: 'https://www.nfe.fazenda.gov.br/portal/',
    defaultDocTypes: ['nfe', 'nfce'],
  },
  cte: {
    listUrl: 'https://www.cte.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=Y0nErnoZpsg=',
    baseUrl: 'https://www.cte.fazenda.gov.br/portal/',
    defaultDocTypes: ['cte'],
  },
  mdfe: {
    listUrl: 'https://dfe-portal.svrs.rs.gov.br/Mdfe/Documentos',
    baseUrl: 'https://dfe-portal.svrs.rs.gov.br/',
    defaultDocTypes: ['mdfe'],
  },
  // NFS-e Nacional: NTs da Reforma Tributária (SE/CGNFS-e) no gov.br.
  nfse: {
    listUrl: 'https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc',
    baseUrl: 'https://www.gov.br/',
    defaultDocTypes: ['nfse'],
  },
};

// ---------------------------------------------------------------------------
// HTTP. Dois cuidados com os portais da Fazenda (ver supabase/scripts/README):
// - TLS: o portal NF-e só aceita suítes TLS 1.2 CBC, que o rustls (Deno /
//   Edge Functions) não implementa — por isso a sincronização roda em Node.
// - Certificado: Let's Encrypt na hierarquia nova (YR2 → Root YR) sem enviar
//   o certificado cruzado; o script carrega certs/le-root-yr-by-x1.pem via
//   NODE_EXTRA_CA_CERTS (nada de desligar a verificação TLS).
// ---------------------------------------------------------------------------
/**
 * GET com cookies e redirecionamentos manuais: o ASP.NET dos portais responde
 * 302 + Set-Cookie (AspxAutoDetectCookieSupport) e só serve a página quando o
 * cookie volta na requisição seguinte.
 */
export async function portalFetch(url: string, timeoutMs = 60000): Promise<Response> {
  const cookies = new Map<string, string>();
  let current = url;
  for (let hop = 0; hop < 6; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const headers: Record<string, string> = {
      'User-Agent': 'KMM-Sys-Revisor-Automatico/1.0 (catalogo de Notas Tecnicas)',
      Accept: 'text/html,application/pdf,*/*',
    };
    if (cookies.size) headers.Cookie = Array.from(cookies.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
    let resp: Response;
    try {
      resp = await fetch(current, { headers, redirect: 'manual', signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
    const setCookies = typeof resp.headers.getSetCookie === 'function'
      ? resp.headers.getSetCookie()
      : (resp.headers.get('set-cookie') || '').split(/,(?=\s*[A-Za-z0-9_.-]+=)/);
    for (const sc of setCookies) {
      const [pair] = sc.split(';');
      const eq = pair.indexOf('=');
      if (eq > 0) cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
    if (resp.status >= 300 && resp.status < 400 && resp.headers.get('location')) {
      await resp.body?.cancel();
      current = new URL(resp.headers.get('location')!, current).toString();
      continue;
    }
    return resp;
  }
  throw new Error(`Redirecionamentos demais em ${url}`);
}

// ---------------------------------------------------------------------------
// Listagens
// ---------------------------------------------------------------------------
function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function cleanText(s: string): string {
  return decodeEntities(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** Extrai número, versão, data e tipos de documento do título de uma NT. */
export function parseNtTitle(titulo: string, portal: NtPortal, fileName = ''): {
  codigo_documento: string | null;
  versao_documento: string | null;
  data_publicacao: string | null;
  doc_types: string[];
} {
  const t = `${titulo} ${fileName}`;
  const num = t.match(/(\d{4})[._](\d{2,3})(?!\d)/);
  const codigo_documento = num ? `NT ${num[1]}.${num[2].padStart(3, '0')}` : null;
  const ver = t.match(/(?<![A-Za-z])v(?:ers[ãa]o)?\s*\.?\s*_?(\d{1,2})[._](\d{1,3})([a-z])?(?![\d])/i);
  const versao_documento = ver ? `${ver[1]}.${ver[2]}${(ver[3] || '').toLowerCase()}` : null;
  const dt = titulo.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  const data_publicacao = dt ? `${dt[3]}-${dt[2]}-${dt[1]}` : null;

  const up = t.toUpperCase();
  const types = new Set<string>();
  if (/\bNFC-?E\b/.test(up)) types.add('nfce');
  if (/\bNF-?E\b/.test(up)) types.add('nfe');
  if (/\bCT-?E\s*OS\b|\bCTEOS\b/.test(up)) types.add('cteos');
  if (/\bCT-?E\b/.test(up)) types.add('cte');
  if (/\bBP-?E\b/.test(up)) types.add('bpe');
  if (/\bGTV-?E\b/.test(up)) types.add('gtve');
  if (/\bMDF-?E\b/.test(up)) types.add('mdfe');
  const doc_types = types.size ? Array.from(types) : [...NT_PORTALS[portal].defaultDocTypes];
  return { codigo_documento, versao_documento, data_publicacao, doc_types };
}

/** Listagem ASP.NET dos portais NF-e e CT-e (exibirArquivo.aspx). */
export function parseFazendaPortalList(html: string, portal: 'nfe' | 'cte'): NtListing[] {
  const start = html.indexOf('conteudoDinamico');
  const body = start >= 0 ? html.slice(start) : html;
  const out: NtListing[] = [];
  let secao: string | null = null;
  const re =
    /<p class="tituloSessao">([\s\S]*?)<\/p>|<a target="_blank" href="(?:&#xD;&#xA;|\s)*(exibirArquivo\.aspx\?conteudo=[^"]+)"\s*>\s*<span class="tituloConteudo">([\s\S]*?)<\/span>\s*<\/a>(?:\s*<br\s*\/?>)?([\s\S]*?)<\/p>/g;
  for (const m of body.matchAll(re)) {
    if (m[1] !== undefined) {
      secao = cleanText(m[1]);
      continue;
    }
    const titulo = cleanText(m[3]);
    if (!/nota\s+t[ée]cnica/i.test(titulo)) continue;
    const meta = parseNtTitle(titulo, portal);
    out.push({
      portal,
      url: NT_PORTALS[portal].baseUrl + decodeEntities(m[2]).trim(),
      titulo,
      descricao: cleanText(m[4] || ''),
      vigente: !/n[ãa]o\s+vigente|revogad|antig|hist[óo]ric/i.test(secao || ''),
      secao,
      ...meta,
    });
  }
  return out;
}

/** Listagem do portal SVRS (MDF-e): tipoArquivo 3 = Notas Técnicas. */
export function parseSvrsMdfeList(html: string): NtListing[] {
  const out: NtListing[] = [];
  for (const art of html.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/g)) {
    const block = art[1];
    const dl = block.match(/download_arquivo_estatico\('MDFE',\s*3,\s*'([^']+)'\);?"\s*>([\s\S]*?)<\/a>/);
    if (!dl) continue;
    const dt = block.match(/<time[^>]*datetime="\s*(\d{2})\/(\d{2})\/(\d{4})"/);
    const fileName = decodeEntities(dl[1]);
    const titulo = cleanText(dl[2]);
    const meta = parseNtTitle(titulo, 'mdfe', fileName);
    const descHtml = block.slice(block.indexOf('</header>') + 9);
    out.push({
      portal: 'mdfe',
      url: `${NT_PORTALS.mdfe.baseUrl}MDFE/DownloadArquivoEstatico/?sistema=MDFE&tipoArquivo=3&nomeArquivo=${encodeURIComponent(fileName)}`,
      titulo: meta.versao_documento && !/v\s*\.?\s*\d/i.test(titulo) ? `${titulo} v${meta.versao_documento}` : titulo,
      descricao: cleanText(descHtml).slice(0, 1000),
      vigente: true,
      secao: 'Notas Técnicas',
      ...meta,
      data_publicacao: dt ? `${dt[3]}-${dt[2]}-${dt[1]}` : null,
    });
  }
  return out;
}

/**
 * Página "Documentação técnica · RTC" da NFS-e Nacional (gov.br): links diretos
 * para os PDFs, com o texto "Nota Técnica SE/CGNFS-e nº 009 versão 1.02 (23/10/2026)".
 * Número e versão também podem vir só no nome do arquivo (nt-003-1-2-..., -v1-02.pdf).
 */
export function parseGovBrNfseList(html: string): NtListing[] {
  const out: NtListing[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*href="(https:\/\/www\.gov\.br\/nfse\/[^"]+\.pdf)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const url = decodeEntities(m[1]);
    const titulo = cleanText(m[2]);
    if (!/nota\s+t[ée]cnica/i.test(titulo) || seen.has(url)) continue;
    seen.add(url);
    const file = url.split('/').pop() || '';
    const num = titulo.match(/n[ºo°]\s*(\d{1,3})/i) || file.match(/n(?:ota-tecnica|t)-(\d{3})/i);
    const verTit = titulo.match(/vers[ãa]o\s*(\d+)[.,](\d+)/i);
    const verFile = file.match(/-v-?(\d+)-(\d+)/i) || file.match(/^nt-\d{3}-(\d+)-(\d+)-/i);
    const ver = verTit || verFile;
    const dt = titulo.match(/(\d{2})\/(\d{2})\/(\d{4})/);
    const codigo = num ? `NT SE/CGNFS-e ${num[1].padStart(3, '0')}` : null;
    out.push({
      portal: 'nfse',
      url,
      titulo: ver && !verTit ? `${titulo} versão ${ver[1]}.${ver[2]}` : titulo,
      descricao: '',
      vigente: true,
      secao: /produ[çc][ãa]o-restrita/.test(url) ? 'Produção restrita' : 'Reforma Tributária do Consumo',
      codigo_documento: codigo,
      versao_documento: ver ? `${Number(ver[1])}.${ver[2].padStart(2, '0')}` : null,
      data_publicacao: dt ? `${dt[3]}-${dt[2]}-${dt[1]}` : null,
      doc_types: ['nfse'],
    });
  }
  return out;
}

function compareVersion(a: string | null, b: string | null): number {
  const parse = (v: string | null) => {
    const m = (v || '').match(/^(\d+)\.(\d+)([a-z])?$/);
    return m ? [Number(m[1]), Number(m[2]), m[3] ? m[3].charCodeAt(0) : 0] : [-1, -1, -1];
  };
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/**
 * Só NTs vigentes:
 * - NF-e: a seção "Documentos vigentes" do próprio portal;
 * - CT-e: o portal lista o histórico inteiro (desde 2009) sem separar o que
 *   vale, então usamos a última versão publicada a partir de
 *   CTE_VIGENCIA_DESDE (NTs nunca revisadas desde então são do leiaute antigo);
 * - todos: só a versão mais recente de cada NT (número + tipo de documento),
 *   sem repetir a mesma NT listada em dois portais.
 */
export const CTE_VIGENCIA_DESDE = '2020-01-01';
export function selectVigentes(listings: NtListing[]): NtListing[] {
  const best = new Map<string, NtListing>();
  for (const l of listings) {
    if (!l.vigente) continue;
    const key = `${l.codigo_documento || l.titulo}|${[...l.doc_types].sort().join(',')}`;
    const cur = best.get(key);
    if (
      !cur ||
      (l.data_publicacao || '') > (cur.data_publicacao || '') ||
      ((l.data_publicacao || '') === (cur.data_publicacao || '') && compareVersion(l.versao_documento, cur.versao_documento) > 0)
    ) {
      best.set(key, l);
    }
  }
  return Array.from(best.values()).filter(
    (l) => l.portal !== 'cte' || (l.data_publicacao || '') >= CTE_VIGENCIA_DESDE,
  );
}

export async function discoverNotasTecnicas(portals: NtPortal[] = ['nfe', 'cte', 'mdfe', 'nfse']): Promise<{
  listings: NtListing[];
  errors: Record<string, string>;
}> {
  const listings: NtListing[] = [];
  const errors: Record<string, string> = {};
  for (const portal of portals) {
    // Os portais derrubam conexões com frequência: até 4 tentativas.
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        const resp = await portalFetch(NT_PORTALS[portal].listUrl);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const html = new TextDecoder('utf-8').decode(new Uint8Array(await resp.arrayBuffer()));
        const items =
          portal === 'mdfe' ? parseSvrsMdfeList(html)
          : portal === 'nfse' ? parseGovBrNfseList(html)
          : parseFazendaPortalList(html, portal);
        if (items.length === 0) throw new Error('nenhuma NT encontrada (layout da página mudou?)');
        listings.push(...items);
        delete errors[portal];
        break;
      } catch (err) {
        errors[portal] = err instanceof Error ? err.message : String(err);
        if (attempt < 4) await new Promise((r) => setTimeout(r, 5000 * attempt));
      }
    }
  }
  return { listings, errors };
}

// ---------------------------------------------------------------------------
// Regras de validação dentro do texto da NT
// ---------------------------------------------------------------------------
const RULE_ID_RE = /^([A-Z]{1,3}\d{1,3}[a-z]?-\d{1,3})\b\s*(.*)$/;
const MODELOS_RE = /^((?:\d{2}(?:\s*[\/,e]\s*\d{2})*)|Todos)\b\s*(.*)$/i;
// "Obrig. 1037 Rejeição: ..." (NF-e) · "Obrig. 1054 Rej. Rejeição: ..." (CT-e/BP-e)
// · "Obrig. 1072 Rej." com a mensagem na linha seguinte.
const OUTCOME_RE =
  /(?:^|\s)(Obrig\.?|Facult\.?|Obrigat[óo]ri[oa]|Facultativ[oa])\s+(\d{3,4})\s*(?:Rej\.?|Rejeita)?\s*(Rejei[çc][ãa]o\b.*|:\s*\S.*)?$/i;
// Cabeçalho das tabelas de validação (com ou sem coluna de ID da regra).
const TABLE_HEADER_RE = /Regra\s+de\s+Valida[çc][ãa]o\s+Aplic/i;
// Cabeçalho de tabela de leiaute: o texto que vem depois não é regra.
const LAYOUT_HEADER_RE = /^#?\s*Campo\s+Ele\s+Pai\b|^#\s+ID\s+Campo\b/i;
const PAGE_NOISE_RE =
  /^(?:P[áa]gina\s+\d+\s*(?:\/|de)\s*\d+|Campo\s+Modelo\s+Regra|Regra\s+de\s+Valida[çc][ãa]o\s+Aplic|#\s+Regra\s+de\s+Valida|#\s+Campo|Nota\s+Fiscal\s+(?:Eletr[ôo]nica|de\s+Consumidor)|Conhecimento\s+de\s+Transporte|Manifesto\s+Eletr|Projeto\s+(?:NF-?e|CT-?e|MDF-?e|BP-?e)|Reforma\s+Tribut[áa]ria\s+–|NT\s+\d{4}[.\/]\d{3}|Nota\s+T[ée]cnica\s+\d{4})/i;
const MAX_ANON_DESC_LINES = 25;

function continuesMessage(prev: string, next: string): boolean {
  if (!next || RULE_ID_RE.test(next) || PAGE_NOISE_RE.test(next) || OUTCOME_RE.test(next)) return false;
  if (TABLE_HEADER_RE.test(next) || LAYOUT_HEADER_RE.test(next) || /^\d{2,3}\s/.test(next)) return false;
  if (next.length > 90) return false; // a coluna de mensagem é estreita; linha longa é texto corrido
  if ((prev.match(/\[/g) || []).length > (prev.match(/\]/g) || []).length) return true; // "[dhCanc:" / "AAAA-MM-DD...]"
  return /^\[|^[a-zà-ú(]/.test(next) ||
    /\b(?:do|da|de|dos|das|o|a|os|as|com|e|ou|para|no|na|nos|nas|em|ao|à|um|uma|que|não)$/i.test(prev);
}

/**
 * Lê as tabelas de regras de validação das NTs e devolve um item por
 * desfecho (cStat). Dois leiautes:
 *  - NF-e/NFC-e: "Regra | Modelo | Regra de Validação | Aplic. | Msg | Descrição"
 *    — cada regra começa com um ID (ex.: UB56-10) e termina em
 *    "Obrig. 1037 Rejeição: ...";
 *  - CT-e/BP-e/MDF-e: "[#] Regra de Validação | Aplic. | cStat | Efeito | Mensagem"
 *    — sem ID; a descrição é o texto entre o cabeçalho (ou o desfecho
 *    anterior) e o desfecho.
 * Cabeçalhos/rodapés de página no meio de uma regra são descartados.
 */
export function extractValidationRules(text: string): NtValidationRule[] {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim());
  const rules: NtValidationRule[] = [];
  let current: { id: string | null; modelos: string | null; desc: string[] } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    if (TABLE_HEADER_RE.test(line)) {
      current = { id: null, modelos: null, desc: [] };
      continue;
    }
    if (LAYOUT_HEADER_RE.test(line)) {
      current = null;
      continue;
    }
    if (PAGE_NOISE_RE.test(line)) continue;

    const idMatch = line.match(RULE_ID_RE);
    let rest = line;
    if (idMatch) {
      let modelos: string | null = null;
      rest = idMatch[2];
      const mm = rest.match(MODELOS_RE);
      if (mm) {
        modelos = mm[1].replace(/\s+/g, '');
        rest = mm[2];
      }
      current = { id: idMatch[1], modelos, desc: [] };
    }

    const out = rest.match(OUTCOME_RE);
    if (out) {
      if (!current) current = { id: null, modelos: null, desc: [] };
      const before = rest.slice(0, out.index).trim();
      if (before) current.desc.push(before);
      let mensagem = (out[3] || '').trim();
      if (!mensagem) {
        // "Obrig. 1072 Rej." — a mensagem começa na linha seguinte.
        const next = lines[i + 1] || '';
        if (/^Rejei[çc][ãa]o\b/i.test(next)) {
          mensagem = next;
          i += 1;
        }
      }
      // A mensagem quebra em várias linhas ("... UF da Chave de" / "Acesso diverge da UF" / "autorizadora").
      for (let k = 0; k < 4 && mensagem && continuesMessage(mensagem, lines[i + 1] || ''); k++) {
        mensagem = `${mensagem} ${lines[i + 1]}`;
        i += 1;
      }
      if (!mensagem) {
        current.desc = [];
        continue;
      }
      const descLines = current.id ? current.desc : current.desc.slice(-MAX_ANON_DESC_LINES);
      // Linhas numeradas ("01 Verificar se ...") das tabelas sem ID.
      const descricao = descLines.join(' ').replace(/^\d{2,3}\s+(?=\D)/, '').replace(/\s+/g, ' ').trim();
      rules.push({
        regra_validacao: current.id,
        modelos: current.modelos,
        descricao_regra: descricao.slice(0, 4000),
        aplicacao: /^facult/i.test(out[1]) ? 'Facult.' : 'Obrig.',
        codigo_rejeicao: out[2],
        mensagem_oficial: mensagem.replace(/^:\s*/, '').replace(/\s+/g, ' ').slice(0, 500),
      });
      current.desc = []; // a mesma regra pode ter outro desfecho (exceções)
      continue;
    }
    if (!current) continue;
    if (rest) current.desc.push(rest);
    if (current.id && current.desc.length > 80) current = null; // texto corrido, não é tabela
    else if (!current.id && current.desc.length > 4 * MAX_ANON_DESC_LINES) current.desc = current.desc.slice(-MAX_ANON_DESC_LINES);
  }

  // Dedupe (a mesma regra aparece em tabelas repetidas de algumas NTs)
  const seen = new Set<string>();
  return rules.filter((r) => {
    const k = `${r.regra_validacao ?? ''}|${r.codigo_rejeicao}|${r.regra_validacao ? '' : r.descricao_regra.slice(0, 80)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function slugForStorage(l: Pick<NtListing, 'portal' | 'codigo_documento' | 'versao_documento' | 'titulo'>, hash: string): string {
  const base = (l.codigo_documento || l.titulo)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9.]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
  const ver = l.versao_documento ? `_v${l.versao_documento}` : '';
  return `notas-tecnicas/${l.portal}/${base}${ver}_${hash.slice(0, 12)}.pdf`;
}

/** CPF formatado no texto → fica 'pending' para revisão LGPD humana. */
export function looksLikeHasCpf(text: string): boolean {
  return /(?<![\d.])\d{3}\.\d{3}\.\d{3}-\d{2}(?!\d)/.test(text);
}
