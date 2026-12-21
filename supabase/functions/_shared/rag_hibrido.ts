// Etapas do RAG que usam o Ollama: reescrita da pergunta, reranking dos
// trechos e verificação de que cada afirmação da resposta tem fonte.
// Todas são opcionais: sem Ollama, ou se ele falhar/demorar, devolvem o
// resultado neutro e o fluxo antigo segue igual.

import { chatJSON, ConfigOllama } from './ollama.ts';

const DOCS = ['nfe', 'nfce', 'cte', 'cteos', 'mdfe', 'nfse'];

export interface PerguntaReescrita {
  docType: string | null;
  codigos: string[];
  tags: string[];
  termos: string[];
}

const SYS_REESCRITA = `Você extrai a intenção de perguntas sobre documentos fiscais eletrônicos brasileiros (NF-e, CT-e, MDF-e, NFS-e).
Responda só JSON: {"doc_type": "nfe"|"nfce"|"cte"|"cteos"|"mdfe"|"nfse"|null, "codigos_rejeicao": ["778"], "tags_xml": ["NCM"], "termos": ["sinônimos técnicos"]}.
"termos": até 6 termos técnicos equivalentes ao que a pessoa escreveu (ex.: "nota recusada" -> "rejeição"; "CST" -> "código de situação tributária"). Não invente códigos que não estão no texto.`;

/** Normaliza o JSON do modelo; tudo que não bate com o formato é descartado. */
export function lerReescrita(j: any, pergunta: string): PerguntaReescrita | null {
  if (!j || typeof j !== 'object') return null;
  const lista = (v: unknown, max: number, re: RegExp) =>
    [...new Set((Array.isArray(v) ? v : []).map((x) => String(x || '').trim()).filter((x) => re.test(x)))].slice(0, max);
  const doc = typeof j.doc_type === 'string' && DOCS.includes(j.doc_type.toLowerCase()) ? j.doc_type.toLowerCase() : null;
  // Código só vale se estiver na pergunta: o modelo não cria rejeição.
  const codigos = lista(j.codigos_rejeicao, 4, /^\d{3,4}$/).filter((c) => new RegExp(`(?<!\\d)${c}(?!\\d)`).test(pergunta));
  return {
    docType: doc,
    codigos,
    tags: lista(j.tags_xml, 6, /^[A-Za-z][A-Za-z0-9_]{1,30}$/),
    termos: lista(j.termos, 6, /^[\p{L}\p{N} .,/-]{3,60}$/u),
  };
}

export async function reescreverPergunta(cfg: ConfigOllama, pergunta: string, timeoutMs = 1800): Promise<PerguntaReescrita | null> {
  const j = await chatJSON(cfg, SYS_REESCRITA, pergunta.slice(0, 1200), timeoutMs, 200);
  return lerReescrita(j, pergunta);
}

/** Texto extra para a busca por palavra: termos e tags que a pessoa não escreveu. */
export function expansaoDaBusca(r: PerguntaReescrita | null, pergunta: string): string {
  if (!r) return '';
  const baixa = pergunta.toLowerCase();
  return [...r.tags, ...r.termos].filter((t) => !baixa.includes(t.toLowerCase())).join(' ');
}

// ---------- Reranking ----------

const SYS_RERANK = `Você avalia se trechos de normas fiscais ajudam a responder uma pergunta.
Para cada trecho dê nota: 3 = responde diretamente; 2 = relevante; 1 = tangencial; 0 = irrelevante.
Responda só JSON: {"notas": [{"i": 1, "n": 3}, ...]} com todos os trechos.`;

/** Lê as notas do modelo; índice fora da faixa ou nota inválida é ignorado. */
export function lerNotas(j: any, total: number): Map<number, number> {
  const out = new Map<number, number>();
  for (const x of Array.isArray(j?.notas) ? j.notas : []) {
    const i = Number(x?.i);
    const n = Number(x?.n);
    if (Number.isInteger(i) && i >= 1 && i <= total && Number.isFinite(n) && n >= 0 && n <= 3) out.set(i, n);
  }
  return out;
}

/**
 * Reordena pela nota do modelo, mantendo a ordem original no empate.
 * Trecho com nota 0 sai. Sem notas suficientes (menos da metade), devolve a
 * lista original: resposta parcial do modelo não descarta nada.
 */
export function aplicarNotas<T>(itens: T[], notas: Map<number, number>): T[] {
  if (notas.size < Math.ceil(itens.length / 2)) return itens;
  return itens
    .map((it, k) => ({ it, k, n: notas.get(k + 1) ?? 1.5 }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || a.k - b.k)
    .map((x) => x.it);
}

export async function reordenarTrechos<T>(
  cfg: ConfigOllama, pergunta: string, itens: T[], texto: (t: T) => string, timeoutMs = 2500,
): Promise<T[]> {
  if (itens.length < 3) return itens;
  const lista = itens.slice(0, 24);
  const corpo = `Pergunta: ${pergunta.slice(0, 600)}\n\n` +
    lista.map((t, i) => `[${i + 1}] ${texto(t).replace(/\s+/g, ' ').slice(0, 500)}`).join('\n');
  const j = await chatJSON(cfg, SYS_RERANK, corpo, timeoutMs, 60 + lista.length * 14);
  return [...aplicarNotas(lista, lerNotas(j, lista.length)), ...itens.slice(24)];
}

// ---------- Verificação ----------

export interface Verificacao {
  total: number;
  suportadas: number;
  semFonte: string[];
}

const SYS_VERIFICA = `Você confere uma resposta sobre documentos fiscais contra o MATERIAL fornecido.
Separe a resposta em afirmações factuais (regras, códigos, campos, valores, prazos). Para cada uma diga se o MATERIAL a sustenta.
Instruções de navegação no sistema e cortesias não contam.
Responda só JSON: {"afirmacoes": [{"texto": "...", "suportada": true}]}.`;

export function lerVerificacao(j: any): Verificacao | null {
  const lista = Array.isArray(j?.afirmacoes) ? j.afirmacoes : null;
  if (!lista) return null;
  const validas = lista.filter((a: any) => a && typeof a.texto === 'string' && typeof a.suportada === 'boolean').slice(0, 20);
  if (!validas.length) return null;
  return {
    total: validas.length,
    suportadas: validas.filter((a: any) => a.suportada).length,
    semFonte: validas.filter((a: any) => !a.suportada).map((a: any) => String(a.texto).slice(0, 200)).slice(0, 5),
  };
}

export async function verificarComMaterial(
  cfg: ConfigOllama, resposta: string, passos: string[], material: string[], timeoutMs = 2500,
): Promise<Verificacao | null> {
  const mat = material.map((t) => t.replace(/\s+/g, ' ').slice(0, 700)).join('\n---\n').slice(0, 9000);
  if (!mat) return null;
  const corpo = `MATERIAL:\n${mat}\n\nRESPOSTA:\n${resposta.slice(0, 2500)}\n${passos.map((p, i) => `${i + 1}. ${p}`).join('\n').slice(0, 1500)}`;
  const j = await chatJSON(cfg, SYS_VERIFICA, corpo, timeoutMs, 700);
  return lerVerificacao(j);
}

/** Mais da metade sem fonte: a resposta não é confiável como "completa". */
export function respostaFraca(v: Verificacao | null): boolean {
  return !!v && v.total >= 2 && v.suportadas / v.total < 0.5;
}
