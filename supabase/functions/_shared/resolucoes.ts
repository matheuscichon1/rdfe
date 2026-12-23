/** Resoluções aprendidas nas conversas do chat (migration 026).
 *
 *  "Isso ajudou? Sim" guarda a conversa e a resposta que resolveu. Na próxima
 *  pergunta parecida, a resolução entra no material da IA (antes das normas)
 *  e aparece na tela como "Já resolvido antes". Aqui ficam a leitura do que a
 *  tela manda e o texto que entra no material; o banco decide se ainda vale. */

import { mascararSensiveis } from './conversa.ts';

const DOCS = new Set(['nfe', 'nfce', 'cte', 'cteos', 'mdfe', 'nfse', 'bpe', 'gtve']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const texto = (v: unknown, max: number) =>
  typeof v === 'string' ? mascararSensiveis(v.replace(/[ \t]+/g, ' ').trim()).slice(0, max) : '';

export interface NovaResolucao {
  pergunta: string;
  conversa: { pergunta: string; resposta: string }[];
  resposta: string;
  passos: string[];
  doc_type: string | null;
  codigos: string[];
  source_ids: string[];
  fontes: { titulo: string; url: string | null }[];
}

/** O que a tela manda junto do "Sim". Devolve null se não há resposta que
 *  valha guardar (resposta curta demais ou sem pergunta). */
export function lerResolucao(body: Record<string, unknown>, codigos: string[]): NovaResolucao | null {
  // deno-lint-ignore no-explicit-any
  const r = (body.resposta && typeof body.resposta === 'object' ? body.resposta : {}) as any;
  const conversa = (Array.isArray(body.conversa) ? body.conversa : [])
    // deno-lint-ignore no-explicit-any
    .map((t: any) => ({ pergunta: texto(t?.pergunta, 600), resposta: texto(t?.resposta, 600) }))
    .filter((t) => t.pergunta)
    .slice(-6);
  // O problema é a primeira mensagem da conversa; o seguimento fica em "conversa".
  const atual = texto(body.pergunta, 2000);
  const pergunta = conversa[0]?.pergunta || atual;
  const resposta = texto(r.texto, 6000);
  if (pergunta.length < 2 || resposta.length < 20) return null;
  const docType = typeof body.doc_type === 'string' && DOCS.has(body.doc_type) ? body.doc_type : null;
  const passos = (Array.isArray(r.passos) ? r.passos : []).map((p: unknown) => texto(p, 500)).filter(Boolean).slice(0, 10);
  const fontesBrutas = Array.isArray(r.fontes) ? r.fontes : [];
  const source_ids = [...new Set(fontesBrutas
    // deno-lint-ignore no-explicit-any
    .map((f: any) => String(f?.id || ''))
    .filter((id: string) => UUID.test(id)))].slice(0, 12) as string[];
  const fontes = fontesBrutas
    // deno-lint-ignore no-explicit-any
    .map((f: any) => ({ titulo: texto(f?.titulo, 200), url: typeof f?.url === 'string' && /^https?:\/\//.test(f.url) ? f.url.slice(0, 500) : null }))
    .filter((f: { titulo: string }) => f.titulo)
    .slice(0, 8);
  return {
    pergunta,
    conversa: atual && atual !== pergunta ? [...conversa, { pergunta: atual, resposta: '' }].slice(-6) : conversa,
    resposta,
    passos,
    doc_type: docType,
    codigos: [...new Set(codigos)].slice(0, 6),
    source_ids,
    fontes,
  };
}

export interface ResolucaoAchada {
  id: string;
  pergunta: string;
  resposta: string;
  passos: string[];
  status: string;
  votos_sim: number;
  confirmado_em: string;
  rank: number;
  /** Ficha de solução (notebooklm/ficha.py): a resposta em campos fixos. */
  ficha?: Record<string, unknown> | null;
}

/** Abaixo disso, o casamento é só uma palavra comum; não vale como resolução. */
export const RANK_MINIMO = 0.2;

export function dataCurta(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10).split('-').reverse().join('/');
}

/** Texto da resolução no material da IA: deixa claro que é experiência da
 *  equipe, não norma, e que só vale se o caso for o mesmo. */
export function resolucaoParaMaterial(r: ResolucaoAchada): string {
  const quem = r.status === 'aprovada' ? 'aprovada por um revisor' : `confirmada por ${r.votos_sim} pessoas`;
  return [
    `RESOLUÇÃO JÁ USADA PELA EQUIPE (${quem}, última confirmação em ${dataCurta(r.confirmado_em)}). Use só se o caso for o mesmo; a norma prevalece.`,
    `Problema: ${r.pergunta}`,
    `Solução: ${r.resposta}`,
    ...(r.passos?.length ? [`Passos: ${r.passos.map((p, i) => `${i + 1}. ${p}`).join(' ')}`] : []),
  ].join('\n').slice(0, 2500);
}
