// Ferramentas do consultor fiscal autônomo.
//
// O consultor responde com o que as ferramentas trouxeram, e cada resultado
// leva a sua fonte. Os modelos gratuitos erram muito ao chamar ferramentas,
// então o próprio código escolhe as ferramentas (planejarFerramentas) a
// partir da pergunta e do XML. O modelo só escreve a resposta. Quem souber
// chamar ferramentas pode pedir mais uma, no formato de FERRAMENTAS_SCHEMA
// (o da OpenAI, que Gemini, Groq e outros aceitam).
//
// Sem rede nem banco aqui: o acesso fica em DepsConsultor, para testar.

import { extractRejectionCodes, filterRelevantPassages, type PassageRow } from './ask.ts';
import { buildCalcExample, detectCalcTopic, type CalcExample } from './calc_examples.ts';
import { docCitado } from './resumo_base.ts';

export type NomeFerramenta =
  | 'consultar_rejeicao'
  | 'buscar_normas'
  | 'regras_por_termo'
  | 'respostas_verificadas'
  | 'validar_xml'
  | 'calcular_tributo'
  | 'buscar_web';

export type TipoFonte = 'regra_oficial' | 'nota_tecnica' | 'resposta_verificada' | 'validacao_xml' | 'calculo' | 'web';

export interface ResultadoWeb {
  titulo: string;
  url: string;
  trecho: string;
}

export interface Fonte {
  tipo: TipoFonte;
  /** O que aparece para o usuário: "NT 2025.002 v1.30, p. 12". */
  titulo: string;
  /** Rota da API para abrir o arquivo da norma, quando houver. */
  url?: string | null;
  /** Web: o trecho lido da página (para a resposta poder entrar na base). */
  trecho?: string;
}

export interface ChamadaFerramenta {
  nome: NomeFerramenta;
  // deno-lint-ignore no-explicit-any
  entrada: Record<string, any>;
}

export interface ResultadoFerramenta {
  ferramenta: NomeFerramenta;
  // deno-lint-ignore no-explicit-any
  entrada: Record<string, any>;
  /** false quando a ferramenta não achou nada ou falhou. */
  ok: boolean;
  /** Texto curto que vai para o modelo, já sem dados pessoais. */
  resumo: string;
  fontes: Fonte[];
  erro?: string;
  /** Dados crus (regras, trechos, respostas) para achar os campos do CAVOK. Não vai na resposta. */
  dados?: { regras?: unknown[]; trechos?: string[]; duvidas?: { pergunta: string; resposta: string }[]; calculo?: string };
}

/** Acesso às bases. Em produção vem da api-v1; nos testes, de objetos fixos. */
export interface DepsConsultor {
  // deno-lint-ignore no-explicit-any
  consultarRejeicao(codigo: string, docType: string): Promise<{ regras: any[]; error: string | null }>;
  buscarTrechos(pergunta: string, docType: string): Promise<{ linhas: PassageRow[]; error: string | null }>;
  /** Mesmo contrato de preValidar() da api-v1: [corpo, status]. */
  validarXml(xml: string): [unknown, number];
  calcular?(pergunta: string): CalcExample | null;
  /** Regras do catálogo cuja descrição usa os termos da pergunta. */
  // deno-lint-ignore no-explicit-any
  buscarRegrasPorTermo?(pergunta: string, docType: string): Promise<{ regras: any[]; error: string | null }>;
  /** Dúvidas pesquisadas e aprovadas por um revisor. */
  buscarRespostasVerificadas?(pergunta: string): Promise<{ respostas: { pergunta: string; resposta: string }[]; error: string | null }>;
  /** Busca na web, usada só quando as bases não trazem nada que responda. */
  buscarWeb?(pergunta: string): Promise<{ resultados: ResultadoWeb[]; error: string | null }>;
}

/** As ferramentas no formato "tools" da OpenAI (Gemini, Groq e afins). */
export const FERRAMENTAS_SCHEMA = [
  {
    type: 'function',
    function: {
      name: 'consultar_rejeicao',
      description: 'Regra oficial de validação de um código de rejeição da SEFAZ (ex.: 778, 1037) ou de erro da NFS-e Nacional (ex.: E0312).',
      parameters: {
        type: 'object',
        properties: {
          codigo: { type: 'string', description: 'Código de 3 ou 4 dígitos, ou E seguido de 4 dígitos.' },
          doc_type: { type: 'string', description: 'nfe, nfce, cte, cteos, mdfe, bpe, gtve ou nfse. Vazio se não souber.' },
        },
        required: ['codigo'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'buscar_normas',
      description: 'Busca trechos das Notas Técnicas e manuais guardados na base. Use para regras, prazos e conceitos.',
      parameters: {
        type: 'object',
        properties: {
          consulta: { type: 'string', description: 'Palavras da dúvida, como o usuário escreveria.' },
          doc_type: { type: 'string', description: 'Tipo de documento. Vazio se não souber.' },
        },
        required: ['consulta'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calcular_tributo',
      description: 'Conta passo a passo de ICMS, ST, DIFAL, IPI, PIS/Cofins ou IBS/CBS com os valores da pergunta.',
      parameters: {
        type: 'object',
        properties: { pergunta: { type: 'string', description: 'A pergunta com os valores e alíquotas.' } },
        required: ['pergunta'],
        additionalProperties: false,
      },
    },
  },
] as const;

const MAX_REJEICOES = 3;

/**
 * Ferramentas que a pergunta pede, sem depender do modelo:
 * código de rejeição citado → consultar_rejeicao; XML → validar_xml;
 * pedido de conta → calcular_tributo; e sempre buscar_normas, que traz os
 * trechos das NTs (com XML e sem texto, só a validação).
 */
export function planejarFerramentas(pergunta: string, xml = '', docType = ''): ChamadaFerramenta[] {
  const p = String(pergunta || '').trim();
  const doc = docType || docCitado(p) || (xml ? docDoXml(xml) : '');
  const plano: ChamadaFerramenta[] = [];
  for (const codigo of extractRejectionCodes(p, MAX_REJEICOES)) {
    plano.push({ nome: 'consultar_rejeicao', entrada: { codigo, doc_type: doc } });
  }
  if (xml.trim()) plano.push({ nome: 'validar_xml', entrada: { xml } });
  if (p && detectCalcTopic(p)) plano.push({ nome: 'calcular_tributo', entrada: { pergunta: p } });
  if (p.length >= 2) {
    plano.push({ nome: 'buscar_normas', entrada: { consulta: p, doc_type: doc } });
    plano.push({ nome: 'regras_por_termo', entrada: { consulta: p, doc_type: doc } });
    plano.push({ nome: 'respostas_verificadas', entrada: { consulta: p } });
  }
  return plano;
}

function docDoXml(xml: string): string {
  if (/<(?:CTe|cteProc)\b/.test(xml)) return 'cte';
  if (/<(?:MDFe|mdfeProc)\b/.test(xml)) return 'mdfe';
  return /<mod>\s*65\s*<\/mod>/.test(xml) ? 'nfce' : 'nfe';
}

/** Lê uma chamada pedida pelo modelo; null se o nome ou a entrada não valem. */
export function lerChamadaDoModelo(nome: unknown, argumentos: unknown): ChamadaFerramenta | null {
  const permitidas: NomeFerramenta[] = ['consultar_rejeicao', 'buscar_normas', 'calcular_tributo'];
  // buscar_web fica de fora: quem decide ir à web é o código.
  if (typeof nome !== 'string' || !permitidas.includes(nome as NomeFerramenta)) return null;
  // deno-lint-ignore no-explicit-any
  let e: any = argumentos;
  if (typeof e === 'string') {
    try { e = JSON.parse(e); } catch { return null; }
  }
  if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
  const doc = typeof e.doc_type === 'string' ? e.doc_type.toLowerCase().trim().slice(0, 10) : '';
  if (nome === 'consultar_rejeicao') {
    const codigo = String(e.codigo ?? '').trim().toUpperCase();
    return /^(?:\d{3,4}|E\d{4})$/.test(codigo) ? { nome, entrada: { codigo, doc_type: doc } } : null;
  }
  if (nome === 'buscar_normas') {
    const consulta = typeof e.consulta === 'string' ? e.consulta.trim().slice(0, 500) : '';
    return consulta.length >= 2 ? { nome, entrada: { consulta, doc_type: doc } } : null;
  }
  const pergunta = typeof e.pergunta === 'string' ? e.pergunta.trim().slice(0, 1000) : '';
  return pergunta.length >= 2 ? { nome: 'calcular_tributo', entrada: { pergunta } } : null;
}

/** Roda uma ferramenta. Nunca lança: falha vira ok=false com o erro. */
export async function executarFerramenta(ch: ChamadaFerramenta, deps: DepsConsultor): Promise<ResultadoFerramenta> {
  const base = { ferramenta: ch.nome, entrada: semXml(ch.entrada) };
  try {
    switch (ch.nome) {
      case 'consultar_rejeicao': return { ...base, ...(await rejeicao(ch.entrada, deps)) };
      case 'buscar_normas': return { ...base, ...(await normas(ch.entrada, deps)) };
      case 'regras_por_termo': return { ...base, ...(await regrasPorTermo(ch.entrada, deps)) };
      case 'respostas_verificadas': return { ...base, ...(await respostasVerificadas(ch.entrada, deps)) };
      case 'buscar_web': return { ...base, ...(await web(ch.entrada, deps)) };
      case 'validar_xml': return { ...base, ...validacao(ch.entrada, deps) };
      case 'calcular_tributo': return { ...base, ...calculo(ch.entrada, deps) };
    }
  } catch (err) {
    return { ...base, ok: false, resumo: '', fontes: [], erro: err instanceof Error ? err.message : String(err) };
  }
}

// O XML não volta no resultado: é grande e pode ter CPF/CNPJ.
// deno-lint-ignore no-explicit-any
function semXml(e: Record<string, any>): Record<string, any> {
  if (typeof e.xml !== 'string') return e;
  const { xml: _xml, ...resto } = e;
  return { ...resto, xml_bytes: _xml.length };
}

type Parcial = Omit<ResultadoFerramenta, 'ferramenta' | 'entrada'>;

// deno-lint-ignore no-explicit-any
function tituloDaNorma(s: any, pagina?: number | null): string {
  if (!s) return 'Base normativa';
  const cod = [s.codigo_documento, s.versao_documento ? `v${String(s.versao_documento).replace(/^v/i, '')}` : ''].filter(Boolean).join(' ');
  const nome = cod || s.titulo || 'Norma';
  return pagina ? `${nome}, p. ${pagina}` : nome;
}

// deno-lint-ignore no-explicit-any
async function rejeicao(e: Record<string, any>, deps: DepsConsultor): Promise<Parcial> {
  const { regras, error } = await deps.consultarRejeicao(e.codigo, e.doc_type || '');
  if (error) return { ok: false, resumo: '', fontes: [], erro: error };
  const lista = (regras || []).slice(0, 4);
  if (!lista.length) return { ok: false, resumo: `Rejeição ${e.codigo}: não está no catálogo da base.`, fontes: [] };
  const linhas = lista.map((r) => `Rejeição ${e.codigo}${r.doc_type ? ` (${r.doc_type})` : ''}: ${r.mensagem_oficial || ''}. ${r.descricao_regra || ''}`.replace(/\s+/g, ' ').trim());
  const fontes: Fonte[] = [];
  const vistos = new Set<string>();
  for (const r of lista) {
    // lookupRejectionRules() da api-v1 devolve "fonte"; a tabela crua, "source".
    const src = r.fonte || r.source || null;
    const t = src ? `${tituloDaNorma(src)}, regra da rejeição ${e.codigo}` : `Catálogo oficial de rejeições, código ${e.codigo}`;
    if (vistos.has(t)) continue;
    vistos.add(t);
    fontes.push({ tipo: 'regra_oficial', titulo: t, url: src?.id ? `/v1/sources/${src.id}/file` : null });
  }
  return { ok: true, resumo: linhas.join('\n'), fontes, dados: { regras: lista.map((r) => ({ ...r, codigo_rejeicao: e.codigo })) } };
}

// deno-lint-ignore no-explicit-any
async function normas(e: Record<string, any>, deps: DepsConsultor): Promise<Parcial> {
  const { linhas, error } = await deps.buscarTrechos(e.consulta, e.doc_type || '');
  if (error) return { ok: false, resumo: '', fontes: [], erro: error };
  const bons = filterRelevantPassages(linhas || [], 5, extractRejectionCodes(e.consulta));
  if (!bons.length) return { ok: false, resumo: 'Nenhum trecho de norma da base trata disso.', fontes: [] };
  const fontes: Fonte[] = [];
  const textos: string[] = [];
  bons.forEach((r) => {
    const titulo = tituloDaNorma(r, r.pagina);
    textos.push(`${titulo}: ${String(r.texto || r.trecho || '').replace(/\s+/g, ' ').trim().slice(0, 1200)}`);
    if (!fontes.some((f) => f.titulo === titulo)) {
      fontes.push({ tipo: 'nota_tecnica', titulo, url: r.tem_arquivo ? `/v1/sources/${r.source_id}/file` : null });
    }
  });
  return { ok: true, resumo: textos.join('\n'), fontes, dados: { trechos: bons.map((r) => String(r.texto || r.trecho || '')) } };
}

// deno-lint-ignore no-explicit-any
async function regrasPorTermo(e: Record<string, any>, deps: DepsConsultor): Promise<Parcial> {
  if (!deps.buscarRegrasPorTermo) return { ok: false, resumo: '', fontes: [] };
  const { regras, error } = await deps.buscarRegrasPorTermo(e.consulta, e.doc_type || '');
  if (error) return { ok: false, resumo: '', fontes: [], erro: error };
  const lista = (regras || []).slice(0, 8);
  if (!lista.length) return { ok: false, resumo: 'Nenhuma regra do catálogo usa esses termos.', fontes: [] };
  const fontes: Fonte[] = [];
  const linhas = lista.map((r) => {
    const src = r.fonte || r.source || null;
    const titulo = src?.codigo_documento || src?.titulo
      ? `${tituloDaNorma(src)}, regra da rejeição ${r.codigo_rejeicao}`
      : `Catálogo oficial de rejeições, código ${r.codigo_rejeicao}`;
    if (!fontes.some((f) => f.titulo === titulo)) fontes.push({ tipo: 'regra_oficial', titulo, url: src?.id ? `/v1/sources/${src.id}/file` : null });
    return `Rejeição ${r.codigo_rejeicao}: ${r.mensagem_oficial || ''}. ${r.descricao_regra || ''}`.replace(/\s+/g, ' ').trim();
  });
  return { ok: true, resumo: linhas.join('\n'), fontes, dados: { regras: lista } };
}

// deno-lint-ignore no-explicit-any
async function respostasVerificadas(e: Record<string, any>, deps: DepsConsultor): Promise<Parcial> {
  if (!deps.buscarRespostasVerificadas) return { ok: false, resumo: '', fontes: [] };
  const { respostas, error } = await deps.buscarRespostasVerificadas(e.consulta);
  if (error) return { ok: false, resumo: '', fontes: [], erro: error };
  const lista = (respostas || []).slice(0, 3);
  if (!lista.length) return { ok: false, resumo: 'Nenhuma resposta verificada trata disso.', fontes: [] };
  return {
    ok: true,
    resumo: lista.map((d) => `Pergunta "${d.pergunta}": ${d.resposta.replace(/\s+/g, ' ').trim().slice(0, 1200)}`).join('\n'),
    fontes: lista.map((d) => ({ tipo: 'resposta_verificada' as const, titulo: `Resposta verificada pelo analista: "${d.pergunta.slice(0, 120)}"` })),
    dados: { duvidas: lista },
  };
}

function host(url: string): string {
  try { return new URL(url).host.replace(/^www\./, ''); } catch { return ''; }
}

// deno-lint-ignore no-explicit-any
async function web(e: Record<string, any>, deps: DepsConsultor): Promise<Parcial> {
  if (!deps.buscarWeb) return { ok: false, resumo: '', fontes: [], erro: 'busca na web não configurada' };
  const { resultados, error } = await deps.buscarWeb(e.consulta);
  if (error) return { ok: false, resumo: '', fontes: [], erro: error };
  const lista = (resultados || []).filter((r) => /^https?:\/\//i.test(r.url) && r.trecho.trim().length >= 40).slice(0, 5);
  if (!lista.length) return { ok: false, resumo: 'A busca na web não achou páginas sobre isso.', fontes: [] };
  return {
    ok: true,
    resumo: lista.map((r) => `${r.titulo} (${host(r.url)}): ${r.trecho.replace(/\s+/g, ' ').trim().slice(0, 1200)}`).join('\n'),
    fontes: lista.map((r) => ({
      tipo: 'web' as const,
      titulo: `${r.titulo.slice(0, 120)} (${host(r.url)})`,
      url: r.url,
      trecho: r.trecho.replace(/\s+/g, ' ').trim().slice(0, 500),
    })),
  };
}

/** Busca no Tavily (plano gratuito: 1.000 créditos por mês). */
export async function buscarNoTavily(
  apiKey: string,
  pergunta: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ resultados: ResultadoWeb[]; error: string | null }> {
  try {
    const resp = await fetchFn('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey.trim()}` },
      body: JSON.stringify({ query: pergunta.slice(0, 400), search_depth: 'basic', max_results: 5, include_answer: false }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!resp.ok) return { resultados: [], error: `busca na web respondeu ${resp.status}` };
    const j = await resp.json();
    // deno-lint-ignore no-explicit-any
    const resultados = ((j?.results || []) as any[]).map((r) => ({
      titulo: String(r.title || r.url || ''),
      url: String(r.url || ''),
      trecho: String(r.content || ''),
    }));
    return { resultados, error: null };
  } catch (err) {
    return { resultados: [], error: `busca na web indisponível (${err instanceof Error ? err.name : 'erro'})` };
  }
}

// deno-lint-ignore no-explicit-any
function validacao(e: Record<string, any>, deps: DepsConsultor): Parcial {
  const [corpo, status] = deps.validarXml(JSON.stringify({ xml: e.xml }));
  // deno-lint-ignore no-explicit-any
  const c = corpo as any;
  if (status !== 200) return { ok: false, resumo: '', fontes: [], erro: c?.error || 'XML inválido' };
  const fonte: Fonte = { tipo: 'validacao_xml', titulo: `Validação do XML: ${c.regras_conferidas ?? 0} regras de negócio conferidas` };
  // deno-lint-ignore no-explicit-any
  const achado = (f: any) => [
    f.codigo ? `rejeição ${f.codigo}` : '',
    f.item ? `item ${f.item}` : '',
    f.campo || '',
    f.mensagem || '',
    f.informado != null ? `informado ${f.informado}` : '',
    f.esperado != null ? `esperado ${f.esperado}` : '',
  ].filter(Boolean).join(' | ');
  const linhas = [
    c.pode_transmitir ? 'O XML passa nas regras conferidas.' : 'O XML seria rejeitado.',
    ...(c.proxima_rejeicao ? [`Próxima rejeição provável: ${achado(c.proxima_rejeicao)}`] : []),
    ...(c.pendencias || []).slice(0, 8).map((f: unknown) => `Pendência: ${achado(f)}`),
    ...(c.conferir || []).slice(0, 4).map((f: unknown) => `Conferir: ${achado(f)}`),
    // deno-lint-ignore no-explicit-any
    ...(c.correcoes || []).slice(0, 8).map((m: any) => `Correção conhecida${m.codigo ? ` (rejeição ${m.codigo})` : ''}: ${m.campo || m.tag}${m.tag && m.campo && m.tag !== m.campo ? ` (${m.tag})` : ''}${m.item ? `, item ${m.item}` : ''}, de ${m.de} para ${m.para}`),
    'Não confere schema (XSD) nem assinatura.',
  ];
  return { ok: true, resumo: linhas.join('\n'), fontes: [fonte] };
}

// deno-lint-ignore no-explicit-any
function calculo(e: Record<string, any>, deps: DepsConsultor): Parcial {
  const ex = (deps.calcular || buildCalcExample)(e.pergunta);
  if (!ex) return { ok: false, resumo: 'A pergunta não pede uma conta que a calculadora conhece.', fontes: [] };
  const linhas = [
    ex.titulo,
    ...ex.premissas.map((p) => `${p.rotulo}: ${p.valor}`),
    ...ex.passos.map((p) => `${p.rotulo} = ${p.formula} = ${p.conta} = ${p.resultado}`),
    ...ex.observacoes,
  ];
  const fontes: Fonte[] = [{ tipo: 'calculo', titulo: `Calculadora do revisor: ${ex.titulo}` }];
  for (const b of ex.base_legal || []) fontes.push({ tipo: 'regra_oficial', titulo: `${b.norma}, ${b.dispositivo}` });
  return { ok: true, resumo: linhas.join('\n'), fontes, dados: { calculo: ex.resumo } };
}

/**
 * Material para o modelo: cada resultado vira um bloco [F1], [F2]... que a
 * resposta cita. Devolve também a lista de fontes na mesma numeração, para a
 * tela mostrar em "Base".
 */
export function materialDasFerramentas(resultados: ResultadoFerramenta[]): { texto: string; fontes: (Fonte & { id: string })[] } {
  const fontes: (Fonte & { id: string })[] = [];
  const blocos: string[] = [];
  for (const r of resultados) {
    if (!r.ok || !r.resumo) continue;
    const ids = r.fontes.map((f) => {
      const ja = fontes.find((x) => x.titulo === f.titulo);
      if (ja) return ja.id;
      const id = `F${fontes.length + 1}`;
      fontes.push({ ...f, id });
      return id;
    });
    blocos.push(`[${ids.join(', ') || 'sem fonte'}] ${r.ferramenta}:\n${r.resumo}`);
  }
  return { texto: blocos.length ? blocos.join('\n\n') : '(nenhuma ferramenta trouxe base)', fontes };
}

/** "Não sei" é obrigatório quando nenhuma ferramenta trouxe base. */
export function semBase(resultados: ResultadoFerramenta[]): boolean {
  return !resultados.some((r) => r.ok && r.resumo && r.fontes.length);
}
