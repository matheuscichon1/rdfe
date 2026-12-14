// Parsers das bases de referência consultadas quando a validação acusa erro.
// Sem dependências de Deno ou Node: roda na edge function (sync-focus-docs,
// api-v1) e no script Node (supabase/scripts/sync-fontes-referencia.ts).
//
// Fontes (todas testadas em 14/12/2026):
//   * campos.focusnfe.com.br/<doc>/<Pagina>.html — campos da API Focus x tag XML
//   * ajuda.webmania.com.br — coleção "Rejeições" (Intercom), um artigo por código
//   * dfe-portal.svrs.rs.gov.br/CFF/ClassificacaoTributaria — JSON embutido na página
//   * dfe-portal.svrs.rs.gov.br/CFF/TabelaIndicadoresDosLocaisDeOperacao — tabela HTML
//   * focusnfe.com.br/guides/nfse/municipios-integrados/ — tabela HTML

// ---------------------------------------------------------------------------
// Utilidades de texto
// ---------------------------------------------------------------------------
export function decodeEntities(s: string): string {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** HTML → texto em uma linha (sem tags, entidades decodificadas). */
export function cleanText(html: string): string {
  return decodeEntities(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** HTML → texto preservando itens de lista e parágrafos como linhas. */
function htmlToLines(html: string): string {
  return decodeEntities(
    String(html || '')
      .replace(/<li\b[^>]*>/gi, '\n• ')
      .replace(/<\/(p|div|li|ul|ol|h\d)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

function brDateToIso(s: string | null | undefined): string | null {
  const m = String(s || '').match(/(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

function isoDatePart(s: string | null | undefined): string | null {
  const m = String(s || '').match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

// ---------------------------------------------------------------------------
// 1. Campos XML da Focus NFe (campos.focusnfe.com.br)
// ---------------------------------------------------------------------------
export interface FocusCampo {
  focus_field_path: string; // 'items[0].cfop' (coleções com [0], como o payload)
  xml_tag_equivalente: string | null;
  tipo: string | null; // 'Integer[4]', 'String[1-6]', 'Coleção[0-500]'
  descricao: string;
  obrigatorio: boolean;
  reforma_tributaria: boolean;
  rejection_codes: string[];
}

const FIELD_ROW_START = '<div class="flex justify-start items-start';

/**
 * A página é uma árvore de blocos: cada campo tem um <h1 class="font-bold mr-3">,
 * o tipo (span colorido), "Tag XML <span>tag</span>", as marcas "obrigatório" /
 * "reforma tributária" e a descrição em .item_description. Campos filhos de
 * uma coleção/grupo ficam dentro de um <div class="... folder">.
 */
export function parseFocusCamposHtml(html: string): FocusCampo[] {
  const out: FocusCampo[] = [];
  // Pilha de divs: para cada <div> aberto, o nome do grupo que ele representa
  // (só os divs "folder"), para montar o caminho completo do campo.
  const stack: Array<string | null> = [];
  let lastField: { name: string; isCollection: boolean } | null = null;
  const tokenRe = /<div\b([^>]*)>|<\/div>|<h1 class="font-bold mr-3">([\s\S]*?)<\/h1>/g;
  const heads: Array<{ index: number; path: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html))) {
    if (m[2] !== undefined) {
      const name = cleanText(m[2]);
      if (!/^[A-Za-z0-9_]+$/.test(name)) continue;
      const parents = stack.filter((s): s is string => !!s);
      const path = [...parents, name].join('.');
      heads.push({ index: m.index, path });
      // Tipo "Coleção[...]" no cabeçalho do campo indica lista (items[0].campo).
      const headEnd = html.indexOf('item_description', m.index);
      const header = html.slice(m.index, headEnd === -1 ? m.index + 600 : Math.min(headEnd, m.index + 2000));
      lastField = { name: path, isCollection: /Cole[çc][ãa]o\[/.test(cleanText(header)) };
      continue;
    }
    if (m[0] === '</div>') {
      stack.pop();
      continue;
    }
    const attrs = m[1] || '';
    const isFolder = /class="[^"]*\bfolder\b[^"]*"/.test(attrs);
    if (isFolder && lastField) {
      const parentPath = lastField.name.split('.').pop()!;
      stack.push(lastField.isCollection ? `${parentPath}[0]` : parentPath);
    } else {
      stack.push(null);
    }
  }

  // Atributos de cada campo: do <h1> até o início da próxima linha de campo.
  for (let i = 0; i < heads.length; i++) {
    const start = heads[i].index;
    const nextRow = html.indexOf(FIELD_ROW_START, start + 10);
    const end = nextRow === -1 ? Math.min(html.length, start + 20000) : nextRow;
    const block = html.slice(start, end);

    const tag = block.match(/Tag XML\s*<span[^>]*>\s*([A-Za-z0-9_]+)\s*<\/span>/);
    const tipo = block.match(/<span class="text-(?:orange|blue|red|purple|yellow|pink|indigo|gray)-\d00[^"]*">([^<]+)<\/span>/);
    const flagsHtml = (block.match(/<div class="text-right[^"]*">([\s\S]*?)<\/div>/) || [])[1] || '';
    const flags = cleanText(flagsHtml).toLowerCase();
    const descIdx = block.indexOf('item_description');
    const descricao = descIdx >= 0 ? htmlToLines(block.slice(block.indexOf('>', descIdx) + 1)) : '';

    out.push({
      focus_field_path: heads[i].path,
      xml_tag_equivalente: tag ? tag[1] : null,
      tipo: tipo ? cleanText(tipo[1]) : null,
      descricao: descricao.slice(0, 4000),
      obrigatorio: /obrigat[óo]rio/.test(flags),
      reforma_tributaria: /reforma tribut/.test(flags),
      rejection_codes: extractRejectionCodesFromProse(descricao),
    });
  }

  // Mesmo campo repetido (ex.: duas variações do mesmo grupo): fica o primeiro.
  const seen = new Set<string>();
  return out.filter((c) => (seen.has(c.focus_field_path) ? false : (seen.add(c.focus_field_path), true)));
}

/** Códigos de rejeição citados em prosa: só com palavra-chave antes. */
export function extractRejectionCodesFromProse(text: string): string[] {
  const codes = new Set<string>();
  const re = /(?:rejei[çc][ãa]o|cstat|c[óo]digo de erro)\s*(?:n[ºo°.]\s*)?[:\-]?\s*(\d{3,4})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) codes.add(m[1]);
  return [...codes];
}

// ---------------------------------------------------------------------------
// 2. WebMania — coleção "Rejeições" e artigos
// ---------------------------------------------------------------------------
export interface WebmaniaArtigoLink {
  url: string;
  slug: string;
}

export const WEBMANIA_BASE = 'https://ajuda.webmania.com.br';

export function parseWebmaniaCollection(html: string): WebmaniaArtigoLink[] {
  const out = new Map<string, WebmaniaArtigoLink>();
  for (const m of String(html || '').matchAll(/href="((?:https:\/\/ajuda\.webmania\.com\.br)?\/pt-BR\/articles\/(\d+-[a-z0-9-]+))"/gi)) {
    const url = m[1].startsWith('http') ? m[1] : `${WEBMANIA_BASE}${m[1]}`;
    // Só artigos de rejeição (a coleção também tem erros da API do produto).
    if (!/rejeicao/.test(m[2])) continue;
    out.set(url, { url, slug: m[2] });
  }
  return [...out.values()];
}

export interface RejeicaoExplicada {
  codigo_rejeicao: string | null;
  doc_type: string | null;
  titulo: string;
  motivo: string | null;
  regra: string | null;
  solucao: string | null;
  referencia_normativa: string | null;
  tags_xml: string[];
}

/** Tipo de documento pelo título do artigo ("NFC-e", "CT-e", "MDF-e"...). */
export function docTypeFromTitle(titulo: string): string | null {
  const t = titulo.toUpperCase();
  if (/\bNFC-?E\b/.test(t)) return 'nfce';
  if (/\bCT-?E\s*OS\b/.test(t)) return 'cteos';
  if (/\bCT-?E\b/.test(t)) return 'cte';
  if (/\bMDF-?E\b/.test(t)) return 'mdfe';
  if (/\bNFS-?E\b/.test(t)) return 'nfse';
  if (/\bNF-?E\b/.test(t)) return 'nfe';
  return null;
}

export function codigoFromTitle(titulo: string): string | null {
  const m = titulo.match(/rejei[çc][ãa]o\s*(?:n[ºo°.]\s*)?(\d{3,4})\b/i) || titulo.match(/^\s*(\d{3,4})\s*[-–:]?\s*rejei/i);
  return m ? m[1] : null;
}

/** Tags XML citadas como "tag: finNFe" ou "tag finNFe". */
export function extractTagsXml(text: string): string[] {
  const tags = new Set<string>();
  for (const m of String(text || '').matchAll(/\btag:?\s*<?([A-Za-z][A-Za-z0-9_]{1,40})>?/g)) {
    if (!/^(xml|de|do|da|no|na)$/i.test(m[1])) tags.add(m[1]);
  }
  return [...tags];
}

/**
 * Artigo do Intercom: título em <h1> (ou <title>), corpo em <article> com
 * parágrafos "Motivo:", "Regra de Validação da Sefaz:", "Solução:" e "Fonte:".
 * O trecho "como corrigir no emissor WebMania" é propaganda do produto e fica de fora.
 */
export function parseWebmaniaArticle(html: string): RejeicaoExplicada | null {
  const h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/);
  const title = html.match(/<title>([\s\S]*?)<\/title>/);
  const titulo = cleanText(h1 ? h1[1] : (title ? title[1].split('|')[0] : ''));
  const a0 = html.indexOf('<article');
  if (!titulo || a0 < 0) return null;
  const a1 = html.indexOf('</article>', a0);
  const body = html.slice(a0, a1 > 0 ? a1 : undefined);

  // Parágrafos do corpo, em ordem.
  const paras = [...body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)].map((m) => cleanText(m[1])).filter(Boolean);
  const secoes: Record<string, string[]> = {};
  let atual: string | null = null;
  const LABELS: Array<[string, RegExp]> = [
    ['motivo', /^motivo\s*:?\s*/i],
    ['regra', /^(?:abaixo\s+)?(?:a\s+)?regra de valida[çc][ãa]o( da sefaz)?\s*:?\s*/i],
    ['solucao', /^(?:solu[çc][ãa]o|corre[çc][ãa]o proposta)\s*:?\s*/i],
    ['fonte', /^(?:fonte|regra dispon[íi]vel em)\s*:?\s*/i],
    ['emissor', /^verifique abaixo como corrigir|^no emissor|^clientes webmania/i],
  ];
  for (const p of paras) {
    const hit = LABELS.find(([, re]) => re.test(p));
    if (hit) {
      atual = hit[0];
      const resto = p.replace(hit[1], '').trim();
      secoes[atual] = secoes[atual] || [];
      if (resto && atual !== 'emissor') secoes[atual].push(resto);
      continue;
    }
    if (/^em caso de d[úu]vidas|^nosso suporte|^ficou com d[úu]vida/i.test(p)) {
      atual = null;
      continue;
    }
    if (atual && atual !== 'emissor') secoes[atual].push(p);
    // Formato antigo: o motivo vem no primeiro parágrafo, sem rótulo.
    else if (!atual) (secoes.intro = secoes.intro || []).push(p);
  }
  const join = (k: string) => (secoes[k] && secoes[k].length ? secoes[k].join('\n').slice(0, 4000) : null);
  const motivo = join('motivo') || join('intro');
  return {
    codigo_rejeicao: codigoFromTitle(titulo),
    doc_type: docTypeFromTitle(titulo),
    titulo,
    motivo,
    regra: join('regra'),
    solucao: join('solucao'),
    referencia_normativa: join('fonte'),
    tags_xml: extractTagsXml(`${motivo || ''}`),
  };
}

// ---------------------------------------------------------------------------
// 2b. Oobj — Base de Conhecimento, categoria "Legislação fiscal" (WordPress)
// ---------------------------------------------------------------------------
// O WordPress da Base de Conhecimento (oobj.com.br/bc) expõe os artigos na API
// REST (/bc/wp-json/wp/v2/posts?categories=ID). Subcategorias de
// "legislacao-fiscal" (id 196): rejeicoes, duvidas-comuns, consulta-informacoes, layouts.
export const OOBJ_API = 'https://oobj.com.br/bc/wp-json/wp/v2';
export const OOBJ_CATEGORIA_RAIZ = 196;

export interface OobjPost {
  link: string;
  title: { rendered: string };
  content: { rendered: string };
  modified?: string;
}

/** Tags XML escritas como <nReceituario> no texto (fora as de HTML comuns). */
function tagsEntreSinais(text: string): string[] {
  const out = new Set<string>();
  for (const m of String(text || '').matchAll(/<\/?([A-Za-z][A-Za-z0-9_]{1,40})\/?>/g)) {
    if (!/^(p|br|b|i|a|li|ul|ol|div|span|strong|em|table|tr|td|th|code|xml)$/i.test(m[1])) out.add(m[1]);
  }
  return [...out];
}

/**
 * Artigo da Oobj: introdução, e seções em <h2>/<h3> como "Causa", "Regra de
 * validação da Sefaz" (tabela Campo-Seq/Modelo/Regra/Msg), "Exceções e
 * observações", "Como resolver" e "Referência". Exemplos ficam de fora.
 */
export function parseOobjPost(post: OobjPost): RejeicaoExplicada | null {
  const titulo = cleanText(post?.title?.rendered || '').replace(/\s*-\s*Como resolver\??$/i, '').trim();
  // Artigos antigos usam <p><strong>Título</strong></p> no lugar de <h2>/<h3>.
  const html = String(post?.content?.rendered || '').replace(
    /<p\b[^>]*>\s*<strong\b[^>]*>([\s\S]*?)<\/strong>\s*<\/p>/gi,
    (todo, dentro) => {
      const t = cleanText(dentro);
      return t && t.length <= 60 && !/<(img|br)\b/i.test(dentro) ? `<h3>${t}</h3>` : todo;
    },
  );
  if (!titulo || !html) return null;
  const partes = html.split(/(<h[23]\b[^>]*>[\s\S]*?<\/h[23]>)/i);
  const secoes: Record<string, string[]> = {};
  let atual = 'motivo';
  const add = (k: string, v: string) => { if (v) (secoes[k] = secoes[k] || []).push(v); };
  for (const parte of partes) {
    const h = parte.match(/^<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>$/i);
    if (h) {
      const t = cleanText(h[1]).toLowerCase();
      if (/regra de valida/.test(t)) atual = 'regra';
      else if (/como resolver|solu[çc][ãa]o|como corrigir/.test(t)) atual = 'solucao';
      else if (/^refer[êe]ncia/.test(t)) atual = 'fonte';
      else if (/^causa|^rejei[çc][ãa]o|exce[çc]|observa|motivo|por que/.test(t)) atual = 'motivo';
      else if (/exemplo/.test(t)) atual = 'ignorar';
      else if (/oobj|conhe[çc]a|fale com|suporte/.test(t)) atual = 'ignorar';
      continue;
    }
    if (atual === 'ignorar') continue;
    for (const cap of parte.matchAll(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/gi)) add('fonte', cleanText(cap[1]));
    const semLegenda = parte.replace(/<figcaption\b[^>]*>[\s\S]*?<\/figcaption>/gi, '');
    if (atual === 'regra') {
      const linhas = [...semLegenda.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
        .map((tr) => [...tr[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => cleanText(c[1])).join(' | '))
        .filter((l) => l && !/^campo-seq/i.test(l));
      add('regra', linhas.length ? linhas.join('\n') : htmlToLines(semLegenda));
    } else {
      // "Referências" solto como linha (sem cabeçalho) vira fonte daí em diante.
      const linhas = htmlToLines(semLegenda).split('\n');
      const i = linhas.findIndex((l) => /^refer[êe]ncias?\s*:?$/i.test(l));
      if (i >= 0) {
        add(atual, linhas.slice(0, i).join('\n'));
        add('fonte', linhas.slice(i + 1).join('\n').replace(/^• /gm, ''));
        atual = 'fonte';
      } else {
        add(atual, linhas.join('\n'));
      }
    }
  }
  const join = (k: string, max = 4000) => (secoes[k] && secoes[k].length ? secoes[k].join('\n').slice(0, max) : null);
  const motivo = join('motivo');
  const regra = join('regra');
  const solucao = join('solucao');
  if (!motivo && !solucao && !regra) return null;
  // Modelo na tabela da regra: 55 = NF-e, 65 = NFC-e.
  const modelo = (regra || '').match(/^[A-Z]{1,3}\d{1,3}[a-z]?-\d+ \| (\d{2})(?:\/(\d{2}))? \|/m);
  const docModelo = modelo ? (modelo[1] === '65' && !modelo[2] ? 'nfce' : modelo[1] === '55' || modelo[1] === '65' ? 'nfe' : modelo[1] === '57' ? 'cte' : modelo[1] === '58' ? 'mdfe' : null) : null;
  // Tags do HTML saem antes; as do XML vêm escapadas (&lt;nReceituario&gt;).
  const textoTags = decodeEntities(html.replace(/<[^>]+>/g, ' '));
  return {
    codigo_rejeicao: codigoFromTitle(titulo),
    doc_type: docTypeFromTitle(titulo) || docModelo || docTypeFromTitle((motivo || '').slice(0, 300)),
    titulo,
    motivo,
    regra,
    solucao,
    referencia_normativa: join('fonte', 1000),
    tags_xml: [...new Set([...extractTagsXml(motivo || ''), ...tagsEntreSinais(textoTags)])].slice(0, 20),
  };
}

// ---------------------------------------------------------------------------
// 3. SVRS — Classificação Tributária (cClassTrib) e Locais de Operação
// ---------------------------------------------------------------------------
export interface ClassificacaoTributaria {
  cclasstrib: string;
  cst: string;
  nome_cst: string | null;
  nome: string;
  nome_reduzido: string | null;
  perc_red_ibs: number | null;
  perc_red_cbs: number | null;
  tipo_aliquota: number | null;
  inicio_vigencia: string | null;
  fim_vigencia: string | null;
  data_publicacao: string | null;
  url_legislacao: string | null;
  doc_types: string[];
  dados: Record<string, unknown>;
}

const IND_DOC: Array<[string, string]> = [
  ['IndNfe', 'nfe'], ['IndNfce', 'nfce'], ['IndCte', 'cte'], ['IndCteos', 'cteos'], ['IndBpe', 'bpe'],
  ['IndBpeta', 'bpeta'], ['IndBpetm', 'bpetm'], ['IndNf3e', 'nf3e'], ['IndNfcom', 'nfcom'], ['IndNfse', 'nfse'],
  ['IndNfag', 'nfag'], ['IndNfgas', 'nfgas'], ['IndNfsvia', 'nfsvia'], ['IndNfabi', 'nfabi'],
];

/** Lê o array JSON `var dadosOriginais = [...]` embutido na página. */
export function parseSvrsClassificacao(html: string): ClassificacaoTributaria[] {
  const marker = 'var dadosOriginais = ';
  const i = html.indexOf(marker);
  if (i < 0) throw new Error('dadosOriginais não encontrado (layout da página mudou?)');
  const start = i + marker.length;
  const json = sliceJsonArray(html, start);
  const csts = JSON.parse(json) as any[];
  const out: ClassificacaoTributaria[] = [];
  for (const cst of csts) {
    for (const ct of cst.ClassificacoesTributarias || []) {
      const { CstNavigation: _nav, ...dados } = ct;
      out.push({
        cclasstrib: String(ct.CodClassTrib),
        cst: String(ct.Cst || cst.Cst),
        nome_cst: cst.NomeCst ?? null,
        nome: String(ct.NomeClassTrib || ct.NomeReduzido || ''),
        nome_reduzido: ct.NomeReduzido ?? null,
        perc_red_ibs: typeof ct.PercRedIbs === 'number' ? ct.PercRedIbs : null,
        perc_red_cbs: typeof ct.PercRedCbs === 'number' ? ct.PercRedCbs : null,
        tipo_aliquota: typeof ct.TipoAliq === 'number' ? ct.TipoAliq : null,
        inicio_vigencia: isoDatePart(ct.DthIniVig),
        fim_vigencia: isoDatePart(ct.DthFimVig),
        data_publicacao: isoDatePart(ct.DthPublicacao),
        url_legislacao: ct.TexUrlLegislacao || null,
        doc_types: IND_DOC.filter(([k]) => ct[k] === true).map(([, v]) => v),
        dados,
      });
    }
  }
  return out;
}

/** Recorta um array JSON a partir de `start` contando colchetes fora de strings. */
function sliceJsonArray(s: string, start: number): string {
  let depth = 0;
  let inStr = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') {
      depth--;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  throw new Error('array JSON sem fechamento');
}

export interface LocalOperacao {
  codigo: string;
  nome: string;
  dispositivo_legal: string | null;
  local_operacao: string | null;
  local_fornecedor: string | null;
  caracteristica_fornecedor: string | null;
  data_publicacao: string | null;
  inicio_vigencia: string | null;
  fim_vigencia: string | null;
}

function tableRows(html: string): string[][] {
  const tb = html.indexOf('<tbody');
  const body = tb >= 0 ? html.slice(tb, html.indexOf('</tbody>', tb)) : html;
  return [...body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map((r) =>
    [...r[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1]));
}

export function parseSvrsLocais(html: string): LocalOperacao[] {
  const out: LocalOperacao[] = [];
  for (const cols of tableRows(html)) {
    if (cols.length < 9) continue;
    const t = cols.map(cleanText);
    if (!/^\d{6}$/.test(t[0])) continue;
    const nz = (v: string) => (v && v !== '-' ? v : null);
    out.push({
      codigo: t[0],
      nome: t[1],
      dispositivo_legal: nz(t[2]),
      local_operacao: nz(t[3]),
      local_fornecedor: nz(t[4]),
      caracteristica_fornecedor: nz(t[5]),
      data_publicacao: brDateToIso(t[6]),
      inicio_vigencia: brDateToIso(t[7]),
      fim_vigencia: brDateToIso(t[8]),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 4. Focus NFe — municípios integrados da NFS-e
// ---------------------------------------------------------------------------
export interface MunicipioNfse {
  codigo_ibge: string;
  municipio: string;
  uf: string;
  ambiente_nacional: string | null;
  url_guia: string | null;
}

export function parseFocusMunicipios(html: string, base = 'https://focusnfe.com.br'): MunicipioNfse[] {
  const out = new Map<string, MunicipioNfse>();
  for (const cols of tableRows(html)) {
    if (cols.length < 3) continue;
    const ibge = cleanText(cols[0]);
    if (!/^\d{7}$/.test(ibge)) continue;
    const href = cols[1].match(/href="([^"]+)"/);
    const uf = cleanText(cols[2]).toUpperCase();
    if (!/^[A-Z]{2}$/.test(uf)) continue;
    out.set(ibge, {
      codigo_ibge: ibge,
      municipio: cleanText(cols[1]),
      uf,
      ambiente_nacional: cleanText(cols[3] || '') || null,
      url_guia: href ? (href[1].startsWith('http') ? href[1] : `${base}${href[1]}`) : null,
    });
  }
  return [...out.values()];
}

// ---------------------------------------------------------------------------
// 5. Pistas no texto do erro para cruzar com as bases
// ---------------------------------------------------------------------------
export interface PistasErro {
  tags_xml: string[];
  cclasstrib: string[];
  cind_op: string[];
  codigos_ibge: string[];
}

/**
 * Do texto do erro (e da mensagem oficial do catálogo) tira o que dá para
 * cruzar: tags XML ("tag: finNFe", "<cClassTrib>"), cClassTrib (6 dígitos
 * citados junto da palavra cClassTrib), cIndOp e códigos IBGE (7 dígitos).
 */
export function extractPistasErro(text: string): PistasErro {
  const t = String(text || '');
  const tags = new Set<string>(extractTagsXml(t));
  for (const m of t.matchAll(/<\/?([A-Za-z][A-Za-z0-9_]{1,40})>/g)) tags.add(m[1]);
  for (const m of t.matchAll(/\[(?:campo|tag)[:\s]+([A-Za-z][A-Za-z0-9_]{1,40})\]/gi)) tags.add(m[1]);
  const near = (kw: RegExp, digits: number) => {
    const found = new Set<string>();
    const re = new RegExp(`(?:${kw.source})[^0-9]{0,30}(\\d{${digits}})(?!\\d)`, 'gi');
    for (const m of t.matchAll(re)) found.add(m[1]);
    return [...found];
  };
  return {
    tags_xml: [...tags].slice(0, 10),
    cclasstrib: near(/cClassTrib|classifica[çc][ãa]o tribut[áa]ria/, 6),
    cind_op: near(/cIndOp|indicador d[oa] local/, 6),
    codigos_ibge: near(/cMun\w*|munic[íi]pio|c[óo]digo IBGE|IBGE/, 7),
  };
}
