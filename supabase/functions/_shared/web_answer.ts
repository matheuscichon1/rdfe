// Resposta complementar com busca na web (Claude + web search).
//
// A base normativa própria continua sendo a fonte principal; a web só
// complementa. Por isso a base legal de uma resposta da web passa por uma
// checagem: só fica a norma cujo número aparece no texto que o próprio
// modelo citou das páginas. O que ele mencionar sem fonte é descartado, e a
// interface diz quantas foram descartadas.

export const WEB_MODEL = 'claude-opus-5-5';

export const WEB_SYSTEM_PROMPT = `Você é um consultor tributário brasileiro que apoia analistas fiscais de um sistema de emissão de documentos fiscais eletrônicos (NF-e, NFC-e, CT-e, MDF-e, NFS-e).

Responda em português do Brasil, em texto corrido e direto, usando a busca na web para fundamentar a resposta. Prefira fontes oficiais (planalto.gov.br, confaz.fazenda.gov.br, portais da SEFAZ, nfe.fazenda.gov.br, receita.fazenda.gov.br) e, na falta delas, conteúdo técnico de referência.

Quando a pergunta envolver cálculo, traga um exemplo numérico completo: premissas com valores, cada passo da conta com o resultado em reais e o valor final. Use as tags da NF-e (vBC, pICMS, vICMS…) quando ajudarem a localizar o campo.

Diga quando algo depende da UF, do regime tributário ou do produto, em vez de apresentar uma regra como única.

Termine sempre com uma seção começando pela linha "BASE LEGAL:". Nela liste, uma por linha e começando com "- ", apenas as normas que as páginas consultadas citam de fato (lei, lei complementar, decreto, convênio, ajuste SINIEF, nota técnica, decisão judicial), com número, ano e dispositivo quando houver. Se as fontes não citarem norma, escreva "- nenhuma identificada nas fontes". Não acrescente norma de memória.`;

export interface WebSource {
  url: string;
  titulo: string;
}

export interface WebLegalRef {
  texto: string;
  fonte_url: string | null;
}

export interface WebAnswer {
  texto: string;
  fontes: WebSource[];
  base_legal: WebLegalRef[];
  base_legal_descartada: number;
  sem_base_legal: boolean;
  buscas: number;
  modelo: string;
}

// Blocos da resposta, só com o que usamos (o SDK traz mais campos).
export interface ContentBlockLike {
  type: string;
  text?: string;
  citations?: Array<{ type: string; url?: string; title?: string | null; cited_text?: string }> | null;
  content?: unknown;
}

function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** Identificadores de norma: "87/1996", "10.833/2003", "142/2018", "574.706", "2025.002". */
export function legalIdentifiers(text: string): string[] {
  const ids = new Set<string>();
  const t = stripAccents(text);
  for (const m of t.matchAll(/(\d{1,3}(?:\.\d{3})*|\d+)\s*\/\s*(\d{4}|\d{2})(?!\d)/g)) {
    const num = m[1].replace(/\./g, '');
    const year = m[2].slice(-2);
    ids.add(`${num}/${year}`);
  }
  for (const m of t.matchAll(/(?:RE|ADI|ADC|REsp|Tema)\s*n?[ºo°.]*\s*(\d{1,3}(?:\.\d{3})+|\d{2,6})/gi)) {
    ids.add(`#${m[1].replace(/\./g, '')}`);
  }
  for (const m of t.matchAll(/\bNT\s*(\d{4})[.\/](\d{3})/gi)) {
    ids.add(`nt${m[1]}.${m[2]}`);
  }
  return [...ids];
}

function textMentions(haystack: string, id: string): boolean {
  return legalIdentifiers(haystack).includes(id);
}

/**
 * Separa o texto da seção "BASE LEGAL:" e devolve a resposta organizada.
 * Cada norma listada só fica se o número dela aparecer em algum trecho
 * citado das páginas consultadas.
 */
export function parseWebResponse(content: ContentBlockLike[], modelo = WEB_MODEL): WebAnswer {
  const fontes = new Map<string, WebSource>();
  const citados: Array<{ url: string; texto: string }> = [];
  let buscas = 0;
  let full = '';

  for (const block of content) {
    if (block.type === 'server_tool_use') buscas++;
    // Fontes: só as páginas que o texto de fato cita, não tudo que a busca trouxe.
    if (block.type === 'text' && typeof block.text === 'string') {
      full += block.text;
      for (const c of block.citations || []) {
        if (c.type !== 'web_search_result_location' || !c.url) continue;
        if (!fontes.has(c.url)) fontes.set(c.url, { url: c.url, titulo: (c.title || c.url).trim() });
        if (c.cited_text) citados.push({ url: c.url, texto: c.cited_text });
      }
    }
  }

  const marker = full.search(/\n?\s*\**\s*BASE LEGAL\s*:?\**\s*:?/i);
  const texto = (marker >= 0 ? full.slice(0, marker) : full).trim();
  const secao = marker >= 0 ? full.slice(marker).replace(/^\s*\**\s*BASE LEGAL\s*:?\**\s*:?/i, '') : '';

  const itens = secao
    .split('\n')
    .map((l) => l.replace(/^\s*[-•*]\s*/, '').replace(/\*\*/g, '').trim())
    .filter((l) => l.length > 2 && !/nenhuma identificada/i.test(stripAccents(l)));

  const base_legal: WebLegalRef[] = [];
  let descartadas = 0;
  for (const item of itens) {
    const ids = legalIdentifiers(item);
    const apoio = ids.length ? citados.find((c) => ids.some((id) => textMentions(c.texto, id))) : undefined;
    if (apoio) base_legal.push({ texto: item, fonte_url: apoio.url });
    else descartadas++;
  }

  return {
    texto,
    fontes: [...fontes.values()],
    base_legal,
    base_legal_descartada: descartadas,
    sem_base_legal: base_legal.length === 0,
    buscas,
    modelo,
  };
}

export function buildWebUserPrompt(pergunta: string, contexto?: { calculo?: string; normas?: string[] }): string {
  let prompt = `Pergunta do analista:\n${pergunta}`;
  if (contexto?.normas?.length) {
    prompt += `\n\nA base normativa interna já encontrou estas fontes; complemente sem repeti-las:\n${contexto.normas.map((n) => `- ${n}`).join('\n')}`;
  }
  if (contexto?.calculo) {
    prompt += `\n\nO sistema já mostra este exemplo de cálculo; confira se a regra está correta e aponte o que muda por UF ou regime:\n${contexto.calculo}`;
  }
  return prompt;
}
