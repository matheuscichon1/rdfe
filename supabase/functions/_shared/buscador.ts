// Busca na web pelo buscador próprio (pasta buscador/), sem IA e sem chave.
//
// O servidor da API chama GET {BUSCADOR_URL}/search?q=... e devolve os
// trechos das páginas indexadas. A base legal só sai quando o próprio trecho
// da página cita a norma: nada é acrescentado de memória.

import type { WebAnswer, WebLegalRef } from './web_answer.ts';

export const BUSCADOR_MODELO = 'buscador-local';

export interface BuscadorTrecho {
  url: string;
  titulo: string;
  host: string;
  trecho: string;
}

export interface BuscadorResposta extends WebAnswer {
  trechos: BuscadorTrecho[];
  total: number;
}

const ENTIDADES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'", '&#39;': "'" };

/** O buscador devolve HTML escapado com <mark>; aqui vira texto puro. */
export function textoPuro(html: string): string {
  return String(html || '')
    .replace(/<\/?mark>/g, '')
    .replace(/&(amp|lt|gt|quot|#x27|#39);/g, (m) => ENTIDADES[m] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
}

// Normas citadas num texto: tipo + número/ano (+ artigo, quando vier junto).
const RE_NORMA = new RegExp(
  '(Lei Complementar|LC|Lei|Decreto(?:-Lei)?|Conv[eê]nio(?: ICMS)?|Ajuste SINIEF|Protocolo ICMS|Instru[çc][ãa]o Normativa(?: RFB)?|IN RFB|Resolu[çc][ãa]o(?: do Senado Federal| CGSN)?|Emenda Constitucional|EC|Portaria)' +
    '\\s*(?:n[º°o.]?\\s*)?(\\d{1,3}(?:\\.\\d{3})*|\\d+)\\s*(?:\\/|,\\s*de\\s+\\d{1,2}\\s+de\\s+\\w+\\s+de\\s+)\\s*(\\d{4}|\\d{2})(?!\\d)' +
    '(?:\\s*,?\\s*(art(?:igo|\\.)\\s*\\d+[ºo°]?(?:-[A-Z])?(?:\\s*,\\s*(?:§\\s*\\d+[ºo°]?|inciso\\s+[IVXLC]+|[IVXLC]+))?))?',
  'gi',
);
const RE_NT = /\bN(?:ota\s+)?T(?:[ée]cnica)?\s*(\d{4})[.\/](\d{3})/gi;

export function normasNoTexto(texto: string): string[] {
  const out = new Map<string, string>();
  for (const m of texto.matchAll(RE_NORMA)) {
    const tipo = m[1].replace(/^LC$/i, 'Lei Complementar').replace(/^EC$/i, 'Emenda Constitucional').replace(/^IN RFB$/i, 'Instrução Normativa RFB');
    const ano = m[3].length === 2 ? m[3] : m[3];
    const chave = `${tipo.toLowerCase()}|${m[2].replace(/\./g, '')}|${ano.slice(-2)}`;
    const art = m[4] ? `, ${m[4].replace(/^artigo/i, 'art.').replace(/\s+/g, ' ')}` : '';
    const atual = out.get(chave);
    if (!atual || (art && !atual.includes(','))) out.set(chave, `${tipo} ${m[2]}/${ano}${art}`);
  }
  for (const m of texto.matchAll(RE_NT)) out.set(`nt|${m[1]}.${m[2]}`, `NT ${m[1]}.${m[2]}`);
  return [...out.values()];
}

/** Monta a resposta no mesmo formato da busca com IA (WebAnswer) + trechos. */
export function montarResposta(pergunta: string, json: { total?: number; results?: Array<Record<string, unknown>> }): BuscadorResposta {
  const trechos: BuscadorTrecho[] = (json.results || [])
    .map((r) => ({
      url: String(r.url || ''),
      titulo: textoPuro(String(r.title_html || r.url || '')),
      host: String(r.host || ''),
      trecho: textoPuro(String(r.snippet_html || '')),
    }))
    .filter((t) => /^https?:\/\//i.test(t.url));

  const base_legal: WebLegalRef[] = [];
  const vistas = new Set<string>();
  for (const t of trechos) {
    for (const norma of normasNoTexto(`${t.titulo}. ${t.trecho}`)) {
      if (vistas.has(norma)) continue;
      vistas.add(norma);
      base_legal.push({ texto: norma, fonte_url: t.url });
    }
  }
  const total = Number(json.total || 0);
  return {
    texto: trechos.length
      ? `O buscador encontrou ${total} ${total === 1 ? 'página' : 'páginas'} sobre "${pergunta}". Os trechos mais relevantes estão abaixo, com o link para cada página.`
      : `O buscador não encontrou páginas sobre "${pergunta}" nos sites que ele indexa. Tente outras palavras, ou peça para incluir o site nas sementes do buscador.`,
    fontes: trechos.map((t) => ({ url: t.url, titulo: t.titulo })),
    trechos,
    total,
    base_legal: base_legal.slice(0, 12),
    base_legal_descartada: 0,
    sem_base_legal: base_legal.length === 0,
    buscas: 1,
    modelo: BUSCADOR_MODELO,
  };
}

/** Resultados da Tavily (texto puro) no mesmo formato da resposta do buscador. */
export function respostaDaTavily(
  pergunta: string,
  resultados: Array<{ titulo: string; url: string; trecho: string }>,
): BuscadorResposta {
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const r = montarResposta(pergunta, {
    total: resultados.length,
    results: resultados.map((x) => {
      let host = '';
      try { host = new URL(x.url).host; } catch (_) { /* url inválida: some no filtro */ }
      return { url: x.url, title_html: esc(x.titulo), host, snippet_html: esc(x.trecho.slice(0, 600)) };
    }),
  });
  const n = r.trechos.length;
  return {
    ...r,
    texto: n
      ? `A busca na web encontrou ${n} ${n === 1 ? 'página' : 'páginas'} sobre "${pergunta}". Os trechos mais relevantes estão abaixo, com o link para cada página. Confira na fonte antes de aplicar.`
      : `A busca na web não encontrou páginas sobre "${pergunta}". Tente outras palavras.`,
    modelo: 'tavily',
  };
}

export class BuscadorError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

/** Consulta o buscador. Termos longos demais são cortados (limite do buscador: 300). */
export async function buscarNoBuscador(
  baseUrl: string,
  pergunta: string,
  fetchFn: typeof fetch = fetch,
  timeoutMs = 8000,
): Promise<BuscadorResposta> {
  const base = baseUrl.replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) throw new BuscadorError('BUSCADOR_URL inválida no servidor.', 503);
  const q = pergunta.replace(/\s+/g, ' ').trim().slice(0, 300);
  let resp: Response;
  try {
    resp = await fetchFn(`${base}/search?q=${encodeURIComponent(q)}&limit=8`, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    throw new BuscadorError(`O buscador não respondeu (${err instanceof Error ? err.name : 'erro'}).`, 504);
  }
  if (resp.status === 400) return montarResposta(q, { total: 0, results: [] });
  if (!resp.ok) throw new BuscadorError(`O buscador respondeu com erro ${resp.status}.`);
  return montarResposta(q, await resp.json());
}
