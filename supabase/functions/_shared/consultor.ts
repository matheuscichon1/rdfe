// Consultor fiscal autônomo: roda as ferramentas que a pergunta pede, monta
// o material com as fontes numeradas (F1, F2…) e pede ao modelo uma
// resposta que só usa esse material.
//
// Travas contra invenção:
//  1. sem nenhuma ferramenta com base, responde "não sei" sem chamar o modelo;
//  2. o modelo tem de dizer quais fontes usou, e só valem as que existem;
//  3. verificarResposta() recusa número fora do material e fonte citada no
//     meio do texto (as fontes vão na lista "Base", à parte).
// Recusada ou sem modelo, vale o resumo das ferramentas, com as fontes.

import {
  type ChamadaFerramenta,
  type DepsConsultor,
  executarFerramenta,
  type Fonte,
  materialDasFerramentas,
  planejarFerramentas,
  type ResultadoFerramenta,
  semBase,
} from './consultor_ferramentas.ts';
import type { FormatoIA, ResultadoIA } from './ia_client.ts';
import { verificarResposta } from './ia_tributaria.ts';

export interface RespostaConsultorIA {
  resposta: string;
  passos: string[];
  /** Ids das fontes usadas (F1, F2…). */
  fontes: string[];
  cobertura: 'completa' | 'parcial' | 'sem_base';
}

export const CONSULTOR_SCHEMA = {
  type: 'object',
  properties: {
    resposta: { type: 'string', description: 'Resposta direta, de 1 a 4 frases.' },
    passos: { type: 'array', items: { type: 'string' }, description: 'O que fazer, em ordem. Vazio se não houver ação.' },
    fontes: { type: 'array', items: { type: 'string' }, description: 'Ids das fontes do material que sustentam a resposta, como "F1".' },
    cobertura: { type: 'string', enum: ['completa', 'parcial', 'sem_base'] },
  },
  required: ['resposta', 'passos', 'fontes', 'cobertura'],
  additionalProperties: false,
} as const;

export const CONSULTOR_SYSTEM = `Você é o consultor fiscal do CAVOK, um ERP brasileiro. Analistas de suporte e contadores perguntam sobre NF-e, NFC-e, CT-e, MDF-e, NFS-e, ICMS, ST, DIFAL, IPI, PIS/Cofins e a reforma tributária (IBS/CBS).

O MATERIAL traz o resultado das ferramentas que já rodaram: regras oficiais de rejeição, trechos de Notas Técnicas, a validação do XML enviado e contas da calculadora. Cada bloco começa com os ids das suas fontes, como [F1].

Regras:
- Use SOMENTE o material. Todo número, alíquota, prazo, código ou data da resposta tem de estar no material ou na pergunta.
- Comece pela resposta direta. Se houver validação do XML, diga o que está errado na nota e o valor certo.
- Em "fontes", liste os ids dos blocos que sustentam a resposta. Não escreva nomes de NT, artigos ou leis no texto: a tela mostra as fontes à parte.
- Se o material responde só parte, responda essa parte e diga em uma frase o que não dá para afirmar (cobertura "parcial"). Se não responde, diga "Não sei: a base não traz isso." e use cobertura "sem_base".
- Ao citar um campo da nota, use o nome amigável e, entre parênteses, a tag do XML: "Alíquota da CBS (pCBS)". Sempre que o material trouxer a tag, ela entra na resposta.
- Se o material trouxer um código de rejeição ligado à resposta (inclusive na validação do XML), diga o código: "rejeição 629".
- Use as palavras da mensagem oficial da rejeição ao explicar a causa (por exemplo, "duplicidade").
- "passos": ações concretas no CAVOK ou na nota, em ordem, no imperativo.
- Português do Brasil, frases curtas, sem markdown.`;

export function lerRespostaConsultor(texto: string): RespostaConsultorIA | null {
  try {
    const j = JSON.parse(texto);
    if (!j || typeof j.resposta !== 'string') return null;
    const cob = ['completa', 'parcial', 'sem_base'].includes(j.cobertura) ? j.cobertura : 'parcial';
    const lista = (v: unknown) => Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x: string) => x.trim()) : [];
    return {
      resposta: j.resposta.trim(),
      passos: lista(j.passos).slice(0, 8),
      fontes: lista(j.fontes).map((f) => f.replace(/[\[\]\s]/g, '').toUpperCase()).slice(0, 12),
      cobertura: cob,
    };
  } catch {
    return null;
  }
}

export const FORMATO_CONSULTOR: FormatoIA<RespostaConsultorIA> = {
  system: CONSULTOR_SYSTEM,
  nome: 'resposta_consultor',
  schema: CONSULTOR_SCHEMA,
  exemplo: '{"resposta": "...", "passos": ["..."], "fontes": ["F1"], "cobertura": "completa" | "parcial" | "sem_base"}',
  ler: lerRespostaConsultor,
};

export function montarPromptConsultor(pergunta: string, material: string): string {
  return `PERGUNTA: ${pergunta}\n\nMATERIAL:\n${material}`;
}

/** Motivo da recusa, ou null se a resposta passou. */
export function verificarConsultor(r: RespostaConsultorIA, prompt: string, idsValidos: string[]): string | null {
  const base = verificarResposta({ resposta: r.resposta, passos: r.passos, campos: [], cobertura: r.cobertura }, prompt);
  if (base) return base;
  const invalidas = r.fontes.filter((f) => !idsValidos.includes(f));
  if (invalidas.length) return `fonte inexistente: ${invalidas.join(', ')}`;
  if (r.cobertura !== 'sem_base' && !r.fontes.length) return 'sem fonte';
  return null;
}

export interface PassoConsultor {
  ferramenta: string;
  // deno-lint-ignore no-explicit-any
  entrada: Record<string, any>;
  ok: boolean;
  erro?: string;
}

export interface RespostaConsultor {
  pergunta: string;
  resposta: string;
  passos: string[];
  /** Fontes usadas, na numeração do material. */
  fontes: (Fonte & { id: string })[];
  cobertura: 'completa' | 'parcial' | 'sem_base';
  /** ia: o modelo escreveu; base: resumo das ferramentas; sem_base: "não sei". */
  origem: 'ia' | 'base' | 'sem_base';
  modelo: string | null;
  ia_motivo?: string;
  /** O que o consultor fez, para a tela mostrar. */
  ferramentas: PassoConsultor[];
}

export const NAO_SEI = 'Não sei: a base não traz material sobre essa pergunta. Ela entrou na fila do que a base ainda não sabe.';

export async function consultar(
  pergunta: string,
  xml: string,
  docType: string,
  deps: DepsConsultor,
  /** null quando não há modelo configurado. */
  chamarModelo: ((prompt: string) => Promise<ResultadoIA<RespostaConsultorIA>>) | null,
): Promise<RespostaConsultor> {
  const plano: ChamadaFerramenta[] = planejarFerramentas(pergunta, xml, docType);
  const resultados: ResultadoFerramenta[] = await Promise.all(plano.map((c) => executarFerramenta(c, deps)));
  const ferramentas = resultados.map((r) => ({ ferramenta: r.ferramenta, entrada: r.entrada, ok: r.ok, ...(r.erro ? { erro: r.erro } : {}) }));
  const comum = { pergunta, ferramentas };

  if (semBase(resultados)) {
    return { ...comum, resposta: NAO_SEI, passos: [], fontes: [], cobertura: 'sem_base', origem: 'sem_base', modelo: null };
  }

  const material = materialDasFerramentas(resultados);
  const prompt = montarPromptConsultor(pergunta, material.texto);
  const doResumo = (motivo: string): RespostaConsultor => ({
    ...comum,
    resposta: resultados.filter((r) => r.ok && r.resumo).map((r) => r.resumo.split('\n')[0]).join(' '),
    passos: [],
    fontes: material.fontes,
    cobertura: 'parcial',
    origem: 'base',
    modelo: null,
    ia_motivo: motivo,
  });
  if (!chamarModelo) return doResumo('sem_modelo');

  const r = await chamarModelo(prompt);
  if (!r.resposta) return doResumo(r.motivo || 'falha');
  const recusa = verificarConsultor(r.resposta, prompt, material.fontes.map((f) => f.id));
  if (recusa) return { ...doResumo(`verificacao (${recusa})`), modelo: r.modelo };
  if (r.resposta.cobertura === 'sem_base') {
    return { ...comum, resposta: NAO_SEI, passos: [], fontes: [], cobertura: 'sem_base', origem: 'sem_base', modelo: r.modelo };
  }
  return {
    ...comum,
    resposta: r.resposta.resposta,
    passos: r.resposta.passos,
    fontes: material.fontes.filter((f) => r.resposta!.fontes.includes(f.id)),
    cobertura: r.resposta.cobertura,
    origem: 'ia',
    modelo: r.modelo,
  };
}
