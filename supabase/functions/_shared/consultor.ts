// Consultor fiscal autônomo: roda as ferramentas que a pergunta pede, monta
// o material com as fontes numeradas (F1, F2…) e pede ao modelo uma
// resposta que só usa esse material.
//
// Sem base interna (ou quando o modelo diz que o material não responde), o
// consultor busca na web e tenta de novo com as páginas achadas. Se ainda
// assim não houver resposta coerente, devolve um erro dizendo isso.
//
// Travas contra invenção:
//  1. sem material nenhum, nem da web, devolve o erro sem chamar o modelo;
//  2. o modelo tem de dizer quais fontes usou, e só valem as que existem;
//  3. verificarResposta() recusa número fora do material e fonte citada no
//     meio do texto (as fontes vão na lista "Base", à parte).
// Recusada ou sem modelo, vale o resumo das ferramentas, com as fontes.

import { linhaDeTurno } from './conversa.ts';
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
import { type FormatoSuporte, lerFormatoSuporte, SUPORTE_EXEMPLO, SUPORTE_OBRIGATORIOS, SUPORTE_PROPRIEDADES, SUPORTE_REGRAS, textoDoFormato } from './formato_suporte.ts';
import { campoDoDocumento, camposAfetados, camposCitadosNaResposta, docCitado, type CampoAfetado, type Material } from './resumo_base.ts';

export interface RespostaConsultorIA {
  resposta: string;
  passos: string[];
  /** Ids das fontes usadas (F1, F2…). */
  fontes: string[];
  cobertura: 'completa' | 'parcial' | 'sem_base';
  /** Análise para o agente e resposta para o cliente (formato padrão). */
  suporte?: FormatoSuporte;
}

export const CONSULTOR_SCHEMA = {
  type: 'object',
  properties: {
    resposta: { type: 'string', description: 'Resposta direta, de 1 a 4 frases.' },
    passos: { type: 'array', items: { type: 'string' }, description: 'O que fazer, em ordem. Vazio se não houver ação.' },
    fontes: { type: 'array', items: { type: 'string' }, description: 'Ids das fontes do material que sustentam a resposta, como "F1".' },
    cobertura: { type: 'string', enum: ['completa', 'parcial', 'sem_base'] },
    ...SUPORTE_PROPRIEDADES,
  },
  required: ['resposta', 'passos', 'fontes', 'cobertura', ...SUPORTE_OBRIGATORIOS],
  additionalProperties: false,
} as const;

export const CONSULTOR_SYSTEM = `Você é o consultor fiscal do CAVOK, um ERP brasileiro. Analistas de suporte e contadores perguntam sobre NF-e, NFC-e, CT-e, MDF-e, NFS-e, ICMS, ST, DIFAL, IPI, PIS/Cofins e a reforma tributária (IBS/CBS).

O MATERIAL traz o resultado das ferramentas que já rodaram: regras oficiais de rejeição, trechos de Notas Técnicas, respostas verificadas, a validação do XML enviado, contas da calculadora e, às vezes, páginas da web. Cada bloco começa com os ids das suas fontes, como [F1].

Regras:
- Use SOMENTE o material. Todo número, alíquota, prazo, código ou data da resposta tem de estar no material ou na pergunta.
- Se houver validação do XML, diga o que está errado na nota e o valor certo. Com a causa clara, comece por ela; faltando dado, siga o cenário de triagem.
- Em "fontes", liste os ids dos blocos que sustentam a resposta. Não escreva nomes de NT, artigos ou leis no texto: a tela mostra as fontes à parte.
- Você só responde sobre documentos fiscais, tributos e o uso do CAVOK. Pergunta de outro assunto (banco, horário, clima, pessoas) recebe cobertura "sem_base", mesmo que o material traga a resposta.
- Páginas da web (bloco buscar_web) valem menos que a base oficial: use só o que elas afirmam com clareza e que não contradiz a base. Página que não trata do tema ou se contradiz não serve.
- Se o material responde só parte, responda essa parte e diga em uma frase o que não dá para afirmar (cobertura "parcial"). Se não responde de forma coerente, use cobertura "sem_base" e escreva em "resposta" só o motivo.
- Ao citar um campo da nota, use o nome amigável e, entre parênteses, a tag do XML: "Alíquota da CBS (pCBS)". Sempre que o material ou a lista CAMPOS DO CAVOK trouxer a tag do campo que a resposta manda conferir, ela entra na resposta.
- Não extrapole: se a pergunta pede um valor (alíquota, prazo, data, código) para um caso, ano ou lugar que o material não traz exatamente, não calcule nem suponha; use cobertura "sem_base".
- Se o material trouxer um código de rejeição ligado à resposta (inclusive na validação do XML), diga o código: "rejeição 629".
- Use as palavras da mensagem oficial da rejeição ao explicar a causa (por exemplo, "duplicidade").
- "passos": ações concretas no CAVOK ou na nota, em ordem, no imperativo.
- Português do Brasil, frases curtas, sem markdown.
${SUPORTE_REGRAS}`;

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
      suporte: lerFormatoSuporte(j),
    };
  } catch {
    return null;
  }
}

export const FORMATO_CONSULTOR: FormatoIA<RespostaConsultorIA> = {
  system: CONSULTOR_SYSTEM,
  nome: 'resposta_consultor',
  schema: CONSULTOR_SCHEMA,
  exemplo: `{"resposta": "...", "passos": ["..."], "fontes": ["F1"], "cobertura": "completa" | "parcial" | "sem_base", ${SUPORTE_EXEMPLO}}`,
  ler: lerRespostaConsultor,
};

export function montarPromptConsultor(pergunta: string, material: string, campos: CampoAfetado[] = [], conversa: string[] = []): string {
  const lista = campos.map((c, i) => {
    const tags = c.itens?.length ? c.itens.map((x) => `${x.rotulo} (${x.tag})`).join('; ') : c.tags.join(', ');
    return `${i + 1}. Tela ${c.menu} > ${c.campo}${tags ? ` — ${tags}` : ''}`;
  });
  const historico = conversa.length ? `CONVERSA ATÉ AQUI (do mais antigo ao mais novo):\n${conversa.join('\n')}\n${linhaDeTurno(conversa)}\n\n` : '';
  return `${historico}${conversa.length ? 'MENSAGEM ATUAL DO CLIENTE' : 'PERGUNTA'}: ${pergunta}\n\nMATERIAL:\n${material}${lista.length ? `\n\nCAMPOS DO CAVOK:\n${lista.join('\n')}` : ''}`;
}

/** Campos do CAVOK que o material aponta, pela mesma regra do Perguntar. */
export function camposDasFerramentas(pergunta: string, docType: string, resultados: ResultadoFerramenta[]): CampoAfetado[] {
  // deno-lint-ignore no-explicit-any
  const de = (nome: string) => resultados.filter((r) => r.ok && r.ferramenta === nome && r.dados) as any[];
  const m: Material = {
    pergunta,
    docType: docType || null,
    regrasDoCodigo: de('consultar_rejeicao').flatMap((r) => r.dados.regras || []),
    regrasPorTermo: de('regras_por_termo').flatMap((r) => r.dados.regras || []),
    regrasCavok: [],
    trechos: de('buscar_normas').flatMap((r) => r.dados.trechos || []),
    calculo: de('calcular_tributo').map((r) => r.dados.calculo).find(Boolean) || null,
    duvidas: de('respostas_verificadas').flatMap((r) => r.dados.duvidas || []).map((d: { pergunta: string; resposta: string }) => ({ ...d, rank: 1 })),
  };
  try {
    return camposAfetados(m);
  } catch {
    return [];
  }
}

/** Motivo da recusa, ou null se a resposta passou. */
export function verificarConsultor(r: RespostaConsultorIA, prompt: string, idsValidos: string[]): string | null {
  const base = verificarResposta({ resposta: r.resposta, passos: r.passos, campos: [], cobertura: r.cobertura, suporte: r.suporte }, prompt);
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
  /** Preenchido quando não houve solução coerente; aí "resposta" repete o erro. */
  erro?: string;
  /** true quando a resposta usou a busca na web. */
  web: boolean;
  resposta: string;
  passos: string[];
  /** Fontes usadas, na numeração do material. */
  fontes: (Fonte & { id: string })[];
  cobertura: 'completa' | 'parcial' | 'sem_base';
  /** ia: o modelo escreveu; base: resumo das ferramentas; sem_solucao: erro. */
  origem: 'ia' | 'base' | 'sem_solucao';
  modelo: string | null;
  ia_motivo?: string;
  /** O que o consultor fez, para a tela mostrar. */
  ferramentas: PassoConsultor[];
  /** Campos do CAVOK a conferir (tela, menu, rota e tags). */
  campos: CampoAfetado[];
  /** Análise para o agente e resposta para o cliente (só quando a IA escreveu). */
  suporte?: FormatoSuporte;
}

export const SEM_SOLUCAO = 'Não foi possível encontrar soluções coerentes para essa pergunta, nem na base nem na web.';

export async function consultar(
  pergunta: string,
  xml: string,
  docType: string,
  deps: DepsConsultor,
  /** null quando não há modelo configurado. */
  chamarModelo: ((prompt: string) => Promise<ResultadoIA<RespostaConsultorIA>>) | null,
  /** forcarWeb: busca na web já na primeira volta (botão "Buscar na web"). */
  opcoes: { forcarWeb?: boolean; conversa?: string[]; consultaWeb?: string } = {},
): Promise<RespostaConsultor> {
  const plano: ChamadaFerramenta[] = planejarFerramentas(pergunta, xml, docType);
  const resultados: ResultadoFerramenta[] = await Promise.all(plano.map((c) => executarFerramenta(c, deps)));
  let usouWeb = false;
  const irParaWeb = async (): Promise<boolean> => {
    if (usouWeb || !deps.buscarWeb || pergunta.trim().length < 2) return false;
    usouWeb = true;
    const w = await executarFerramenta({ nome: 'buscar_web', entrada: { consulta: opcoes.consultaWeb || pergunta } }, deps);
    resultados.push(w);
    return w.ok;
  };
  const passos = () => resultados.map((r) => ({ ferramenta: r.ferramenta, entrada: r.entrada, ok: r.ok, ...(r.erro ? { erro: r.erro } : {}) }));
  const semSolucao = (modelo: string | null, motivo?: string): RespostaConsultor => ({
    pergunta, erro: SEM_SOLUCAO, resposta: SEM_SOLUCAO, passos: [], fontes: [], cobertura: 'sem_base', origem: 'sem_solucao',
    modelo, web: usouWeb, ferramentas: passos(), campos: [], ...(motivo ? { ia_motivo: motivo } : {}),
  });

  if (opcoes.forcarWeb) await irParaWeb();
  if (semBase(resultados) && !(await irParaWeb())) return semSolucao(null);

  let ultimoModelo: string | null = null;
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    const material = materialDasFerramentas(resultados);
    const campos = camposDasFerramentas(pergunta, docType, resultados);
    const prompt = montarPromptConsultor(pergunta, material.texto, campos, opcoes.conversa || []);
    const doResumo = (motivo: string, modelo: string | null = null): RespostaConsultor => ({
      pergunta,
      resposta: resultados.filter((r) => r.ok && r.resumo).map((r) => r.resumo.split('\n')[0]).join(' '),
      passos: [],
      fontes: material.fontes,
      cobertura: 'parcial',
      origem: 'base',
      modelo,
      web: usouWeb,
      ia_motivo: motivo,
      ferramentas: passos(),
      campos,
    });
    if (!chamarModelo) return doResumo('sem_modelo');

    const r = await chamarModelo(prompt);
    if (!r.resposta) return doResumo(r.motivo || 'falha');
    ultimoModelo = r.modelo;
    if (r.resposta.cobertura === 'sem_base') {
      // O material não respondia: tenta a web uma vez, depois desiste.
      if (await irParaWeb()) continue;
      return semSolucao(r.modelo);
    }
    const recusa = verificarConsultor(r.resposta, prompt, material.fontes.map((f) => f.id));
    if (recusa) return doResumo(`verificacao (${recusa})`, r.modelo);
    return {
      pergunta,
      resposta: r.resposta.resposta,
      passos: r.resposta.passos,
      fontes: material.fontes.filter((f) => r.resposta!.fontes.includes(f.id)),
      cobertura: r.resposta.cobertura,
      origem: 'ia',
      modelo: r.modelo,
      web: usouWeb,
      ferramentas: passos(),
      // Campos que a resposta cita pela tag entram também, só das telas do documento.
      campos: [...campos, ...camposCitadosNaResposta(
        [r.resposta.resposta, ...r.resposta.passos, textoDoFormato(r.resposta.suporte)].join(' '), docType || docCitado(pergunta) || null,
      ).filter((c) => !campos.some((x) => x.tela === c.tela && x.campo === c.campo))]
        .filter((c) => campoDoDocumento(c, docType || docCitado(pergunta) || null)).slice(0, 8),
      ...(r.resposta.suporte ? { suporte: r.resposta.suporte } : {}),
    };
  }
  return semSolucao(ultimoModelo);
}
