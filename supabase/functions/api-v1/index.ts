import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.120.0';
import {
  computeConfidenceScore,
  extractNormativeRules,
} from '../_shared/normative_parser.ts';
import {
  calculateExpectedTax,
  extractTaxTablesFromText,
  FormulaTipo,
} from '../_shared/tax_calculator.ts';
import {
  extractSefazRejection,
  getPayloadValueByPath,
} from '../_shared/sefaz_dilution.ts';
import { sha256Hex } from '../_shared/pdf_extractor.ts';
import {
  ilikeContains,
  isIsoDate,
  normalizeUf,
  quoteFilterValue,
} from '../_shared/postgrest_filter.ts';
import {
  coverageLevel,
  extractRejectionCodes,
  filterRelevantPassages,
  ehReforma,
  ehFonteReforma,
  avisoDeVigencia,
  PassageRow,
} from '../_shared/ask.ts';
import { buildCalcExample, CalcExample } from '../_shared/calc_examples.ts';
import { buildWebUserPrompt } from '../_shared/web_answer.ts';
import { askClaudeWithWeb, WebAnswerError } from '../_shared/web_client.ts';
// Núcleo fiscal compartilhado com a página (cópia de docs/fiscal-core.js; o teste
// fiscal_core_sync.test.ts garante que as duas cópias são iguais).
import '../_shared/fiscal_core.js';
import tabelaCClassTrib from '../_shared/cclasstrib.json' with { type: 'json' };
import tabelaUf from '../_shared/uf.json' with { type: 'json' };
// deno-lint-ignore no-explicit-any
(globalThis as any).FiscalCore.setTabelaUf(tabelaUf);
import { montarCalendario } from '../_shared/vigencias.ts';
import { diffRegras, escolherAnterior, type FonteNt, type RegraNt } from '../_shared/nt_diff.ts';
import { lerContextoJson, lerConversa } from '../_shared/conversa.ts';
import { detectarDivergencia, type Divergencia } from '../_shared/divergencia.ts';
import { BuscadorError, buscarNoBuscador, respostaDaTavily } from '../_shared/buscador.ts';
import { buscarReferencias } from '../_shared/referencias.ts';
import { campoDoDocumento, camposAfetados, camposCitadosNaResposta, docCitado, montarResumo, termosParaBusca, type CampoAfetado, type Material } from '../_shared/resumo_base.ts';
import { montarConversacaoBase } from '../_shared/conversacao_base.ts';
import { executarConsensoAgentes } from '../_shared/agentes_consenso.ts';
import { executarCicloProfessor } from '../_shared/agente_professor.ts';
import { IA_MODEL, IA_SYSTEM, montarPromptIA, verificarResposta } from '../_shared/ia_tributaria.ts';
import { SUPORTE_REGRAS } from '../_shared/formato_suporte.ts';
import { perguntarCompativelComFormato, perguntarIA, perguntarIACompativel } from '../_shared/ia_client.ts';
import { consultar, FORMATO_CONSULTOR } from '../_shared/consultor.ts';
import { textoDoFormato } from '../_shared/formato_suporte.ts';
import { entendimentoParaMaterial } from '../_shared/curador.ts';
import { lerResolucao, RANK_MINIMO, resolucaoParaMaterial, type ResolucaoAchada } from '../_shared/resolucoes.ts';
import { camposDaTela, linhasDeTela, telaInformada, telasDoDocumento } from '../_shared/telas_cavok.ts';
import { buscarNoTavily } from '../_shared/consultor_ferramentas.ts';
import { comPrazo, gerarEmbeddings, lerConfigOllama, vetorParaTexto } from '../_shared/ollama.ts';
import { expansaoDaBusca, reescreverPergunta, reordenarTrechos, respostaFraca, verificarComMaterial } from '../_shared/rag_hibrido.ts';
// deno-lint-ignore no-explicit-any
const FiscalCore = (globalThis as any).FiscalCore;
// Correção de documentos (mesma cópia da página: docs/correcao-core.js).
import '../_shared/correcao_core.js';
// deno-lint-ignore no-explicit-any
const CorrecaoCore = (globalThis as any).CorrecaoCore;
FiscalCore.setTabelaCClassTrib(tabelaCClassTrib);

const WEB_LIMIT_USER = Math.max(1, Number(Deno.env.get('WEB_ANSWER_DAILY_LIMIT_USER')) || 20);
const WEB_LIMIT_TOTAL = Math.max(1, Number(Deno.env.get('WEB_ANSWER_DAILY_LIMIT_TOTAL')) || 200);
// IA tributária do Perguntar: respostas novas por dia (as do cache não contam).
const IA_LIMIT_USER = Math.max(1, Number(Deno.env.get('IA_DAILY_LIMIT_USER')) || 60);
const IA_LIMIT_ANON = Math.max(1, Number(Deno.env.get('IA_DAILY_LIMIT_ANON')) || 100);
const IA_LIMIT_TOTAL = Math.max(1, Number(Deno.env.get('IA_DAILY_LIMIT_TOTAL')) || 500);
const IA_CACHE_DIAS = 7;

/**
 * Resposta da IA tributária para o material do Perguntar. Sem chave, sem cota
 * ou se a resposta não passar na verificação, devolve ia null e o motivo; o
 * site mostra então o resumo extrativo.
 */
async function respostaDaIA(
  adminClient: SupabaseClient,
  material: Material,
  campos: CampoAfetado[],
  resumo: string[],
  userId: string | null,
  avaliacao: OpcoesAvaliacao | null = null,
): Promise<{ ia: Record<string, unknown> | null; ia_motivo?: string }> {
  // Provedor: um compatível com a OpenAI (IA_API_URL + IA_API_KEY + IA_MODELO;
  // ex.: Ollama, Gemini, Groq) ou a Anthropic direta
  // (ANTHROPIC_API_KEY). O compatível tem prioridade quando configurado.
  const urlCompat = Deno.env.get('IA_API_URL');
  const keyCompat = Deno.env.get('IA_API_KEY');
  // A prova de qualidade pode trocar a lista de modelos do provedor compatível.
  const modeloCompat = avaliacao?.modelo || Deno.env.get('IA_MODELO');
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  const compativel = !!(urlCompat && modeloCompat); // chave opcional (Ollama local)
  if (!compativel && !apiKey) return { ia: null, ia_motivo: 'sem_chave' };
  const modeloUsado = compativel ? modeloCompat! : IA_MODEL;

  const prompt = montarPromptIA(material, campos, resumo);
  // A chave leva o texto das instruções da IA: mudou o prompt, as respostas
  // guardadas com o prompt antigo deixam de valer sozinhas. "fmt6" é o formato
  // do Copiloto Fiscal (triagem ou solução, com a conversa no prompt).
  const versaoPrompt = (await sha256Hex(IA_SYSTEM + SUPORTE_REGRAS)).slice(0, 12);
  const chave = await sha256Hex(`fmt6|${versaoPrompt}|${modeloUsado}|${material.docType || ''}|${prompt}`);
  const montar = (r: any, modelo: string | null, cache: boolean) => ({
    resposta: r.resposta,
    passos: r.passos,
    campos: juntarCampos(
      (r.campos as number[]).map((i) => campos[i - 1]).filter(Boolean),
      camposCitadosNaResposta([r.resposta, ...(r.passos || []), textoDoFormato(r.suporte)].join(' '), material.docType || docCitado(material.pergunta) || null),
      material.docType || docCitado(material.pergunta) || null,
    ),
    cobertura: r.cobertura,
    ...(r.suporte ? { suporte: r.suporte } : {}),
    modelo,
    cache,
  });

  const desde = new Date(Date.now() - IA_CACHE_DIAS * 86400_000).toISOString();
  if (!avaliacao?.semCache) {
    const { data: emCache } = await adminClient.from('ia_respostas').select('resposta, modelo')
      .eq('chave', chave).gte('created_at', desde).maybeSingle();
    if (emCache) return { ia: montar(emCache.resposta, emCache.modelo, true) };
  }

  // A chave de serviço (prova noturna) não gasta a cota dos usuários.
  const chaveUso = userId ? `u:${userId}` : 'anon';
  if (!avaliacao?.semCota) {
    const { data: restante, error: cotaErro } = await adminClient.rpc('consumir_cota_ia', {
      p_chave: chaveUso,
      p_limite_chave: userId ? IA_LIMIT_USER : IA_LIMIT_ANON,
      p_limite_total: IA_LIMIT_TOTAL,
    });
    if (cotaErro) return { ia: null, ia_motivo: 'indisponivel' };
    if (restante === -1 || restante === -2) return { ia: null, ia_motivo: 'cota' };
  }

  const r = compativel
    ? await perguntarIACompativel(urlCompat!, keyCompat || '', modeloCompat!, prompt)
    : await perguntarIA(apiKey!, prompt);
  if (!r.resposta) {
    if (!avaliacao?.semCota) await adminClient.rpc('devolver_cota_ia', { p_chave: chaveUso });
    return { ia: null, ia_motivo: r.motivo || 'falha' };
  }
  const recusa = verificarResposta(r.resposta, prompt);
  if (recusa) {
    console.warn(`ask/ia: resposta recusada (${recusa}) para: ${material.pergunta.slice(0, 120)}`);
    return { ia: null, ia_motivo: `verificacao (${recusa})` };
  }
  await adminClient.from('ia_respostas').upsert({
    chave, pergunta: material.pergunta, doc_type: material.docType || null, resposta: r.resposta, modelo: r.modelo,
    created_at: new Date().toISOString(),
  });
  return { ia: montar(r.resposta, r.modelo, false) };
}

// Campos escolhidos pela IA + campos que ela cita pela tag, sem repetir e só
// das telas do documento da pergunta.
function juntarCampos(escolhidos: CampoAfetado[], citados: CampoAfetado[], docType: string | null): CampoAfetado[] {
  const out: CampoAfetado[] = [];
  for (const c of [...escolhidos, ...citados]) {
    if (!campoDoDocumento(c, docType)) continue;
    if (out.some((x) => x.tela === c.tela && x.campo === c.campo)) continue;
    out.push(c);
  }
  return out.slice(0, 8);
}

interface OpcoesAvaliacao {
  modelo?: string;
  semCache: boolean;
  semCota: boolean;
}

function ehChaveDeServico(req: Request, serviceKey: string): boolean {
  const auth = req.headers.get('Authorization') || '';
  return !!serviceKey && auth === `Bearer ${serviceKey}`;
}

// deno-lint-ignore no-explicit-any
function lerOpcoesAvaliacao(v: any, servico: boolean): OpcoesAvaliacao | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const modelo = typeof v.modelo === 'string' && v.modelo.trim() ? v.modelo.trim().slice(0, 300) : undefined;
  return { modelo, semCache: v.sem_cache === true, semCota: servico };
}

// Pergunta que voltou sem resposta entra na fila de lacunas (migration 016).
// Se a tabela ainda não existe, segue sem registrar.
// deno-lint-ignore no-explicit-any
async function registrarSeSemBase(adminClient: SupabaseClient, r: any): Promise<void> {
  const semBase = r?.ia ? r.ia.cobertura === 'sem_base' : !(r?.resumo || []).length;
  if (!semBase) return;
  const codigo = (r.codigos || [])[0]?.codigo || null;
  const { error } = await adminClient.rpc('registrar_lacuna', {
    p_pergunta: r.pergunta, p_doc_type: r.doc_type || null, p_codigo: codigo, p_tipo: 'sem_base',
  });
  if (error) console.warn('lacunas: não registrou:', error.message);
}

// Monta a resposta do Perguntar (regras, trechos, resumo, campos do CAVOK e
// IA). Usada por POST /v1/ask e por POST /v1/conserto.
interface OpcoesPergunta {
  pergunta: string;
  docType: string;
  limite: number;
  isReviewer: boolean;
  userId: string | null;
  iaDesligada: boolean;
  /** Turnos anteriores da conversa (linhas 'Cliente:'/'Copiloto:') e o que o cliente disse neles. */
  conversa?: string[];
  perguntasAnteriores?: string[];
  avaliacao: OpcoesAvaliacao | null;
  /** Conserto: a nota real já tem os valores; o exemplo genérico confunde. */
  semExemploDeCalculo?: boolean;
}

async function responderPergunta(
  adminClient: SupabaseClient,
  o: OpcoesPergunta,
): Promise<{ status: number; body: any }> {
  const { pergunta, docType, limite, isReviewer } = o;
  // Numa conversa, o código e o documento podem ter vindo em mensagens anteriores.
  const perguntaBusca = [...(o.perguntasAnteriores || []), pergunta].join(' ').slice(-1500);
  // Ollama (opcional): reescrita da pergunta e embedding em paralelo, com
  // prazo curto. Falhou ou demorou: segue só com a busca por palavra.
  const ollama = lerConfigOllama();
  const [reescrita, embs] = ollama
    ? await Promise.all([
        comPrazo(reescreverPergunta(ollama, perguntaBusca), 2000, null),
        comPrazo(gerarEmbeddings(ollama, [perguntaBusca.slice(-1200)]), 2000, null),
      ])
    : [null, null];
  const embPergunta = embs?.[0] ? vetorParaTexto(embs[0]) : null;
  const buscaExpandida = `${perguntaBusca} ${expansaoDaBusca(reescrita, perguntaBusca)}`.trim().slice(-1500);
  let docBusca = docType || docCitado(perguntaBusca) || reescrita?.docType || '';
  const codigos = [];
  for (const codigo of extractRejectionCodes(perguntaBusca)) {
    const { regras: todas, error } = await lookupRejectionRules(adminClient, codigo, docBusca, isReviewer);
    if (error) return { status: 500, body: { error } };
    let regras = todas;
    if (!docBusca) {
      const tipos = (r: any): string[] => r.doc_types || [];
      const nfe = todas.filter((r: any) => tipos(r).some((t) => t === 'nfe' || t === 'nfce'));
      const primeiro = tipos(todas[0] || {})[0];
      regras = nfe.length ? nfe : todas.filter((r: any) => tipos(r).includes(primeiro));
    }
    codigos.push({ codigo, regras: regras.slice(0, 4) });
  }
  if (!docBusca) {
    const tiposDosCodigos = codigos.flatMap((c) => c.regras.flatMap((r: any) => r.doc_types || []));
    docBusca = !tiposDosCodigos.length || tiposDosCodigos.includes('nfe') ? 'nfe' : tiposDosCodigos[0];
  }

  // Reforma tributária (IBS/CBS/cClassTrib): as NTs RTC e as LCs vêm primeiro.
  const reforma = ehReforma(perguntaBusca);
  // Com embedding: busca híbrida (RRF palavra + vetor). Sem a migration 028
  // ou sem embedding, a busca por palavra de sempre.
  let rows: PassageRow[] | null = null;
  let semantico = false;
  if (embPergunta) {
    const h = await adminClient.rpc('buscar_trechos_hibrido', {
      p_q: buscaExpandida, p_embedding: embPergunta, p_doc_type: docBusca, p_include_pending: isReviewer, p_limit: 24,
    });
    if (!h.error) { rows = (h.data || []) as PassageRow[]; semantico = true; }
    else console.warn('ask: busca híbrida indisponível:', h.error.message);
  }
  if (!rows) {
    const { data, error: searchError } = await adminClient.rpc('search_passages', {
      p_q: buscaExpandida,
      p_doc_type: docBusca,
      p_include_pending: isReviewer,
      p_limit: 20,
    });
    if (searchError) return { status: 500, body: { error: searchError.message } };
    rows = (data || []) as PassageRow[];
  }
  // Reranking pelo Ollama: tira trecho irrelevante antes do prompt.
  if (ollama && rows.length >= 3) {
    const antes = rows;
    rows = await comPrazo(reordenarTrechos(ollama, pergunta, rows, (r) => r.texto || r.trecho || ''), 2800, antes);
    if (rows !== antes) semantico = true;
  }

  const trechos = filterRelevantPassages(rows, limite, codigos.map((c) => c.codigo), reforma ? ehFonteReforma : undefined, { semantico }).map((r) => ({
    source_id: r.source_id,
    pagina: r.pagina,
    trecho: r.trecho,
    texto: r.texto,
    termos_encontrados: r.termos_encontrados,
    termos_total: r.termos_total,
    fonte: {
      id: r.source_id,
      titulo: r.titulo,
      codigo_documento: r.codigo_documento,
      versao_documento: r.versao_documento,
      tipo_fonte: r.tipo_fonte,
      doc_types: r.doc_types || [],
      data_publicacao: r.data_publicacao,
      arquivo: r.tem_arquivo ? `/v1/sources/${r.source_id}/file` : null,
    },
  }));

  const calculo = o.semExemploDeCalculo ? null : buildCalcExample(pergunta);

  // Cruza com o resto da base: regras oficiais e regras do catálogo CAVOK
  // que usam os termos mais específicos da pergunta.
  const termos = termosParaBusca(pergunta);
  let regrasPorTermo: any[] = [];
  let regrasCavok: any[] = [];
  if (termos.length) {
    const filtro = (col: string) => termos.map((t) => `${col}.ilike.%${t}%`).join(',');
    const rpt = await buscarRegrasPorTermo(adminClient, pergunta, docBusca, isReviewer);
    if (rpt.error) return { status: 500, body: { error: rpt.error } };
    regrasPorTermo = rpt.regras;
    const termosNorm = termos.map((t) => t.toLowerCase());

    const codigosPergunta = codigos.map((c) => c.codigo);
    let qc = adminClient
      .from('normative_rules')
      .select('screen_key, field_label, rule_desc, correction_suggestion, codigo_rejeicao')
      .eq('status', 'approved')
      .eq('vigente', true)
      .or([filtro('rule_desc'), ...codigosPergunta.map((c) => `codigo_rejeicao.ilike.%${c}%`)].join(','))
      .limit(30);
    qc = qc.eq('doc_type', docBusca);
    const { data: rc, error: rcError } = await qc;
    if (rcError) return { status: 500, body: { error: rcError.message } };
    regrasCavok = ((rc || []) as any[]).map((r) => {
      const desc = String(r.rule_desc || '').toLowerCase();
      const porCodigo = codigosPergunta.some((c) => String(r.codigo_rejeicao || '').includes(c));
      const termosNaRegra = termosNorm.filter((t) => desc.includes(t)).length;
      return { ...r, forte: porCodigo || termosNaRegra >= Math.min(2, termos.length) };
    });
  }

  // Dúvidas fiscais pesquisadas na web e aprovadas por um revisor. Se a
  // tabela ainda não existe (migration 014 não aplicada), segue sem elas.
  let duvidas: { pergunta: string; resposta: string; rank: number }[] = [];
  {
    const { data: dv, error: dvError } = await adminClient.rpc('buscar_duvidas', { p_q: pergunta, p_limit: 3 });
    if (!dvError) duvidas = ((dv || []) as any[]).filter((d) => Number(d.rank) >= 0.05)
      .map((d) => ({ pergunta: String(d.pergunta || ''), resposta: String(d.resposta || ''), rank: Number(d.rank) }));
  }

  // Conhecimento curado e publicado (entendimentos_curados): vem primeiro no material.
  let entendimentos: string[] = [];
  {
    const termos = [...new Set(perguntaBusca.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]{4,}/g) || [])].slice(0, 8);
    const modelosDoDoc: Record<string, string[]> = { nfe: ['55'], cte: ['57', '67'], nfse: ['nfse'] };
    if (termos.length) {
      const { data: ents, error: entErr } = await adminClient.from('entendimentos_curados')
        .select('titulo, referencia_fonte, regra_e_condicoes, excecoes_e_limites, orientacao_resposta_chat, modelos')
        .eq('publicado', true).eq('ativo', true)
        .textSearch('texto_tsv', termos.join(' or '), { type: 'websearch', config: 'portuguese' })
        .limit(4);
      const doDoc = modelosDoDoc[docBusca || ''];
      // Sem a tabela (migration 025) ou sem casamento, segue sem entendimentos.
      if (!entErr) {
        entendimentos = ((ents || []) as any[])
          .filter((e) => !doDoc || !e.modelos?.length || e.modelos.some((m: string) => doDoc.includes(m)))
          .slice(0, 2).map(entendimentoParaMaterial);
      }
    }
  }

  // Resoluções que a equipe já confirmou no chat ("Isso ajudou? Sim") e que
  // ainda valem (migration 026). A prova de qualidade mede só a base: pula.
  let resolucoes: ResolucaoAchada[] = [];
  if (!o.avaliacao) {
    const args = { p_q: perguntaBusca, p_doc_type: docBusca || null, p_codigos: codigos.map((c) => c.codigo), p_limit: 3 };
    let { data: rs, error: rsErr } = embPergunta
      ? await adminClient.rpc('buscar_resolucoes_hibrido', { ...args, p_embedding: embPergunta })
      : await adminClient.rpc('buscar_resolucoes', args);
    if (rsErr && embPergunta) ({ data: rs, error: rsErr } = await adminClient.rpc('buscar_resolucoes', args));
    // Sem a tabela (migration 026 não aplicada), segue sem resoluções.
    if (!rsErr) resolucoes = ((rs || []) as ResolucaoAchada[]).filter((r) => Number(r.rank) >= RANK_MINIMO).slice(0, 2);
    if (resolucoes.length) adminClient.rpc('contar_uso_resolucoes', { p_ids: resolucoes.map((r) => r.id) }).then(() => {}, () => {});
  }
  // Respostas parecidas que a equipe reprovou: entram como "não repetir".
  let reprovadas: string[] = [];
  if (embPergunta && !o.avaliacao) {
    const { data: ng } = await adminClient.rpc('buscar_resolucoes_negativas', { p_embedding: embPergunta, p_doc_type: docBusca || null, p_limit: 2 });
    reprovadas = ((ng || []) as any[]).map((n) =>
      `NÃO REPETIR — resposta reprovada pela equipe para pergunta parecida ("${String(n.pergunta).slice(0, 160)}"): ${String(n.resposta).slice(0, 400)}${n.motivo ? ` (motivo: ${String(n.motivo).slice(0, 160)})` : ''}`);
  }

  // Regra da reforma que a NT ainda não pôs em produção: avisa antes de corrigir.
  const avisosVigencia: { codigo: string; aviso: string }[] = [];
  for (const c of codigos) {
    for (const r of c.regras as any[]) {
      const aviso = avisoDeVigencia(`${r.descricao_regra || ''} ${r.trecho_citado || ''}`);
      if (aviso && !avisosVigencia.some((x) => x.codigo === c.codigo)) avisosVigencia.push({ codigo: c.codigo, aviso });
    }
  }
  if (reforma && !avisosVigencia.length && codigos.length) {
    for (const t of trechos) {
      const texto = t.texto || '';
      for (const c of codigos) {
        const i = texto.search(new RegExp(`(?<!\\d)${c.codigo}(?!\\d)`));
        if (i < 0) continue;
        const aviso = avisoDeVigencia(texto.slice(Math.max(0, i - 900), i + 200));
        if (aviso && !avisosVigencia.some((x) => x.codigo === c.codigo)) avisosVigencia.push({ codigo: c.codigo, aviso });
      }
    }
  }

  const material = {
    pergunta,
    docType: docBusca,
    conversa: o.conversa || [],
    duvidas,
    regrasDoCodigo: codigos.flatMap((c) => c.regras.map((r: any) => ({ ...r, codigo_rejeicao: c.codigo }))),
    regrasPorTermo,
    regrasCavok,
    trechos: [
      ...avisosVigencia.map((a) => `VIGÊNCIA da rejeição ${a.codigo}: ${a.aviso}`),
      ...resolucoes.map(resolucaoParaMaterial), ...entendimentos, ...trechos.map((t) => t.texto || t.trecho || ''),
      ...reprovadas,
    ],
    calculo: calculo ? calculo.resumo : null,
  };

  // Código que a base descreve de outro jeito que a mensagem digitada.
  const divergencias: Divergencia[] = [];
  for (const c of codigos) {
    const r = c.regras[0];
    const d = detectarDivergencia(pergunta, c.codigo, r?.mensagem_oficial || r?.descricao_regra);
    if (d) divergencias.push(d);
  }

  const resumo = montarResumo(material);
  let campos = camposAfetados(material);
  // Campo sem tela no catálogo: a IA pergunta em qual tela do CAVOK o erro
  // aparece. Quando o cliente responde, os campos dessa tela que combinam com
  // o erro entram primeiro na lista.
  const anteriores = o.perguntasAnteriores || [];
  let tela = anteriores.length ? telaInformada([...anteriores.slice(1), pergunta], docBusca) : null;
  // Tela que um revisor já aprovou para o código (migration 027): vale sem
  // perguntar ao cliente.
  if (!tela && docBusca && codigos.length) {
    const { data: nomeMapeado } = await adminClient.rpc('tela_mapeada', { p_codigos: codigos.map((c: any) => c.codigo), p_doc_type: docBusca });
    if (typeof nomeMapeado === 'string') tela = telasDoDocumento(docBusca).find((t) => t.nome === nomeMapeado) || null;
  }
  if (tela) {
    const textosErro = [perguntaBusca, ...material.regrasDoCodigo.map((r: any) => `${r.mensagem_oficial || ''} ${r.descricao_regra || ''}`)];
    const daTela = camposDaTela(tela, textosErro);
    campos = [...daTela, ...campos.filter((c) => !daTela.some((x) => x.tela === c.tela && x.campo === c.campo))].slice(0, 8);
  }
  const relataErro = codigos.length > 0 || /\b(erro|rejei|falha|diverg|n[aã]o (autoriza|transmite|emite|salva|aceita)|bloque|inv[aá]lid)/i.test(perguntaBusca);
  const perguntaTela = !tela && !campos.length && relataErro;
  (material as any).telas = linhasDeTela(tela, telasDoDocumento(docBusca), perguntaTela);
  // { "ia": false } pede só o resumo extrativo (testes, comparação).
  // Timeout curto (4.5s) na IA externa para não travar o chat quando o provedor estiver lento ou sem cota.
  const ia = o.iaDesligada
    ? { ia: null, ia_motivo: 'desligada' }
    : await Promise.race([
        respostaDaIA(adminClient, material, campos, resumo, o.userId, o.avaliacao),
        new Promise<{ ia: null; ia_motivo: string }>((resolve) =>
          setTimeout(() => resolve({ ia: null, ia_motivo: 'timeout_4500ms' }), 4500),
        ),
      ]);
  // Verificação pelo Ollama: cada afirmação da IA precisa estar no material.
  // Resposta em cache já passou por aqui; maioria sem fonte vira "parcial" e
  // entra na fila de lacunas.
  let verificacao: Awaited<ReturnType<typeof verificarComMaterial>> = null;
  if (ollama && ia.ia && !(ia.ia as any).cache) {
    const iaR: any = ia.ia;
    const materialTexto = [
      ...material.regrasDoCodigo.map((r: any) => `${r.mensagem_oficial || ''} ${r.descricao_regra || ''} ${r.trecho_citado || ''}`),
      ...material.regrasCavok.map((r: any) => `${r.field_label || ''}: ${r.rule_desc || ''} ${r.correction_suggestion || ''}`),
      ...material.duvidas.map((d) => `${d.pergunta} ${d.resposta}`),
      ...material.trechos.filter((t) => !t.startsWith('NÃO REPETIR')),
    ];
    verificacao = await comPrazo(verificarComMaterial(ollama, String(iaR.resposta || ''), iaR.passos || [], materialTexto), 2800, null);
    if (respostaFraca(verificacao)) {
      if (iaR.cobertura === 'completa') iaR.cobertura = 'parcial';
      adminClient.rpc('registrar_lacuna', {
        p_pergunta: pergunta, p_doc_type: docBusca || null, p_codigo: codigos[0]?.codigo || null, p_tipo: 'sem_base',
      }).then(() => {}, () => {});
    }
  }
  const avisosTexto = avisosVigencia.map((a) => a.aviso);
  const divergenciasTexto = divergencias.map((d: any) => ({
    tipo: d.tipo,
    descricao: d.descricao || d.aviso || d.texto || '',
  }));
  const conversacao = montarConversacaoBase({
    material,
    campos,
    resumo: resumo.join('\n'),
    docType: docBusca,
    avisosVigencia: avisosTexto,
    divergencias: divergenciasTexto,
    telasOpcoes: perguntaTela ? telasDoDocumento(docBusca).map((t) => t.nome) : [],
  });
  const consenso = executarConsensoAgentes({
    material,
    campos,
    avisosVigencia: avisosTexto,
    divergencias: divergenciasTexto,
  });
  const iaFinal = ia.ia
    ? ia
    : {
        ...ia,
        ia: {
          resposta: conversacao.resposta,
          passos: conversacao.passos,
          campos: conversacao.campos,
          modo: conversacao.modo,
          origem: 'base',
          ...(conversacao.sugestoes?.length ? { sugestoes: conversacao.sugestoes } : {}),
          consenso: {
            houve_divergencia: consenso.houveDivergencia,
            confianca: consenso.confianca,
            ensino_cruzado: consenso.ensinoCruzado,
            sintese: consenso.sinteseParaIA,
          },
        },
      };

  // Auto-aprendizado fechado (não-bloqueante): grava consensos de alta confiança na base.
  if (
    consenso.confianca === 'alta' &&
    !consenso.houveDivergencia &&
    conversacao.modo !== 'respiro_humano' &&
    conversacao.modo !== 'fora_da_base' &&
    iaFinal.ia?.resposta
  ) {
    adminClient
      .from('resolucoes')
      .upsert(
        {
          pergunta: pergunta.slice(0, 500),
          resposta: String(iaFinal.ia.resposta).slice(0, 4000),
          passos: iaFinal.ia.passos || [],
          doc_type: docBusca || 'nfe',
          status: 'aprendida',
        },
        { onConflict: 'pergunta', ignoreDuplicates: true },
      )
      .then(() => {}, () => {});
  }

  return { status: 200, body: {
    pergunta,
    doc_type: docBusca,
    ...iaFinal,
    conversacao,
    consenso_agentes: consenso,
    resumo,
    campos,
    ...(tela ? { tela: { nome: tela.nome, menu: tela.menu, rota: tela.rota } } : {}),
    // Na triagem, a tela pode virar botões de um clique.
    ...(perguntaTela ? { telas_opcoes: telasDoDocumento(docBusca).map((t) => t.nome) } : {}),
    codigos,
    trechos,
    calculo,
    divergencias,
    ...(avisosVigencia.length ? { avisos_vigencia: avisosVigencia } : {}),
    ...(reforma ? { reforma: true } : {}),
    ...(verificacao ? { verificacao: { total: verificacao.total, suportadas: verificacao.suportadas, sem_fonte: verificacao.semFonte } } : {}),
    busca: { hibrida: !!embPergunta, reranking: semantico && !!ollama, reescrita: !!reescrita },
    resolucoes: resolucoes.map((r) => ({
      id: r.id, pergunta: r.pergunta, resposta: r.resposta, passos: r.passos || [], status: r.status,
      votos_sim: r.votos_sim, confirmado_em: r.confirmado_em,
    })),
    cobertura: coverageLevel(codigos.filter((c) => c.regras.length > 0).length, trechos.length + regrasPorTermo.length),
  } };
}

function calcSummary(ex: CalcExample): string {
  return [
    ex.titulo,
    ...ex.premissas.map((p) => `${p.rotulo}: ${p.valor}`),
    ...ex.passos.map((p) => `${p.rotulo} = ${p.formula} = ${p.conta} = ${p.resultado}`),
  ].join('\n');
}

const DOC_TYPES = new Set(['nfe', 'nfce', 'cte', 'cteos', 'bpe', 'gtve', 'mdfe', 'nfse']);

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  // Cabeçalhos de segurança: o navegador não adivinha o tipo do conteúdo e
  // as respostas (que podem trazer dados fiscais) não ficam em cache.
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
};

// Rotas de consulta que só respondem a quem entrou na conta.
export function exigeLogin(method: string, path: string): boolean {
  if (method === 'GET' && (path === '/v1/validate' || path === '/v1/referencias' || /^\/v1\/rejections\/[^/]+$/.test(path))) return true;
  if (method === 'POST' && (path === '/v1/validate' || path === '/v1/ask' || path === '/v1/ask/web')) return true;
  return false;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

/** Pré-validação antes de transmitir (rota /v1/pre-validar). Devolve [corpo, status]. */
export function preValidar(bruto: string): [unknown, number] {
  // deno-lint-ignore no-explicit-any
  let body: any = null;
  try { body = JSON.parse(bruto); } catch { body = null; }
  const xml = body && typeof body.xml === 'string' ? body.xml.trim() : '';
  if (!xml) return [{ error: 'Envie um JSON com "xml" (o XML da NF-e/NFC-e, assinado ou não).' }, 400];
  if (!FiscalCore.looksLikeNFeXml(xml)) return [{ error: 'O XML não é de NF-e/NFC-e.' }, 400];
  try {
    const sim = CorrecaoCore.simular(xml);
    const cor = CorrecaoCore.corrigirXml(xml);
    // deno-lint-ignore no-explicit-any
    const achado = (f: any) => ({ codigo: f.codigo || null, regra: f.regra || null, item: f.item || null, campo: f.campo, mensagem: f.mensagem, como_corrigir: f.como_corrigir || null, informado: f.informado ?? null, esperado: f.esperado ?? null });
    return [{
      pode_transmitir: sim.passaria,
      proxima_rejeicao: sim.proxima ? achado(sim.proxima) : null,
      pendencias: sim.pendencias.map(achado),
      conferir: sim.conferir.map(achado),
      regras_conferidas: sim.regrasConferidas,
      // deno-lint-ignore no-explicit-any
      correcoes: cor.mudancas.map((m: any) => ({ item: m.item, campo: m.campo, tag: m.tag, de: m.de, para: m.para, em_cascata: m.efeito })),
      passaria_depois_de_corrigir: cor.mudancas.length ? CorrecaoCore.simular(cor.xml).passaria : sim.passaria,
      aviso: 'Confere as regras de negócio que o revisor automático conhece; não substitui a validação da SEFAZ nem confere o schema e a assinatura.'
    }, 200];
  } catch (err) {
    return [{ error: (err as Error).message }, 400];
  }
}

/** Parse a JSON object body; null when the body is missing or not a JSON object. */
// deno-lint-ignore no-explicit-any
export function auditPayload(body: Record<string, any>): { status: number; body: unknown } {
  try {
    if (typeof body.xml === 'string' && body.xml.trim()) {
      const xml = body.xml.trim();
      if (FiscalCore.looksLikeRetorno(xml)) {
        return { status: 200, body: { tipo: 'retorno', ...FiscalCore.parseRetorno(xml) } };
      }
      if (!FiscalCore.looksLikeNFeXml(xml)) {
        return { status: 400, body: { error: 'O XML não é de NF-e/NFC-e nem um retorno da SEFAZ.' } };
      }
      const model = FiscalCore.modelFromXml(xml);
      return { status: 200, body: auditResponse(model) };
    }
    if (body.json && typeof body.json === 'object' && !Array.isArray(body.json)) {
      if (!FiscalCore.isFocusNfe(body.json)) {
        return { status: 400, body: { error: 'O JSON não parece uma NF-e no formato Focus NFe v2 (faltam items e os campos da operação).' } };
      }
      return { status: 200, body: auditResponse(FiscalCore.modelFromFocus(body.json)) };
    }
    return { status: 400, body: { error: 'Informe "xml" (texto) ou "json" (objeto).' } };
  } catch (err) {
    return { status: 400, body: { error: (err as Error).message } };
  }
}

// deno-lint-ignore no-explicit-any
function auditResponse(model: any) {
  const { achados, conferidas } = FiscalCore.auditDetalhado(model);
  const prazos = FiscalCore.prazos(model);
  return {
    tipo: 'nota',
    origem: model.origem,
    chave: model.chave || null,
    numero: model.ide.nNF || null,
    pode_transmitir: !achados.some((f: { severidade: string }) => f.severidade === 'corrigir'),
    // deno-lint-ignore no-explicit-any
    achados: achados.map((f: any) => ({ ...f, cce: prazos ? FiscalCore.cceInfo(f) : undefined })),
    conferidas,
    prazos,
  };
}

/** Lê o corpo como texto, parando (null) se passar de `limite` bytes. */
async function lerAteLimite(req: Request, limite: number): Promise<string | null> {
  if (!req.body) return '';
  const reader = req.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limite) {
      await reader.cancel().catch(() => {});
      return null;
    }
    partes.push(value);
  }
  const tudo = new Uint8Array(total);
  let o = 0;
  for (const p of partes) { tudo.set(p, o); o += p.byteLength; }
  return new TextDecoder().decode(tudo);
}

async function readJsonObject(req: Request): Promise<Record<string, any> | null> {
  try {
    const body = await req.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

async function getAuthContext(req: Request, supabaseUrl: string, anonKey: string) {
  const authHeader = req.headers.get('Authorization') || '';
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return { user: null, role: 'leitor', userClient };

  const { data: roleRow } = await userClient
    .from('user_roles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle();

  return { user, role: roleRow?.role || 'leitor', userClient };
}

/**
 * Regras oficiais (NT vigente) de um código de rejeição, uma entrada por regra
 * (a mesma regra vem repetida para nfe/nfce). Usa adminClient, então reaplica
 * o filtro de LGPD da RLS para quem não é revisor.
 */
/** Regras do catálogo oficial cuja descrição usa os termos da pergunta. */
async function buscarRegrasPorTermo(
  adminClient: SupabaseClient,
  pergunta: string,
  docBusca: string,
  isReviewer: boolean,
): Promise<{ regras: any[]; error: string | null }> {
  const termos = termosParaBusca(pergunta);
  if (!termos.length) return { regras: [], error: null };
  const filtro = termos.map((t) => `descricao_regra.ilike.%${t}%`).join(',');
  const { data: rr, error } = await adminClient
    .from('rejection_code_catalog')
    .select('codigo_rejeicao, mensagem_oficial, descricao_regra, doc_type, source:legal_sources(id, titulo, codigo_documento, versao_documento, pii_review_status)')
    .eq('vigente', true)
    .or(filtro)
    .eq('doc_type', docBusca)
    .limit(80);
  if (error) return { regras: [], error: error.message };
  const termosNorm = termos.map((t) => t.toLowerCase());
  const vistos = new Set<string>();
  const regras = ((rr || []) as any[])
    .filter((r) => isReviewer || !r.source || ['clean', 'anonymized'].includes(r.source.pii_review_status))
    .filter((r) => { const k = r.descricao_regra || ''; if (vistos.has(k)) return false; vistos.add(k); return true; })
    .map((r) => ({ r, n: termosNorm.filter((t) => String(r.descricao_regra || '').toLowerCase().includes(t)).length }))
    .sort((a, b) => b.n - a.n)
    .filter((x) => x.n >= Math.min(2, termos.length))
    .slice(0, 12)
    .map((x) => x.r);
  return { regras, error: null };
}

// Ferramentas do consultor (base interna + web). A busca na web pode vir
// pronta (o botão "Buscar na web" já buscou e não paga a Tavily duas vezes).
function depsDoConsultor(
  adminClient: SupabaseClient,
  isReviewer: boolean,
  buscarWebPronto?: (q: string) => Promise<{ resultados: { titulo: string; url: string; trecho: string }[]; error: string | null }>,
) {
  return {
    consultarRejeicao: (codigo: string, doc: string) => lookupRejectionRules(adminClient, codigo, doc, isReviewer),
    buscarTrechos: async (q: string, doc: string) => {
      const { data, error } = await adminClient.rpc('search_passages', { p_q: q, p_doc_type: doc || 'nfe', p_include_pending: isReviewer, p_limit: 20 });
      return { linhas: (data || []) as PassageRow[], error: error?.message || null };
    },
    validarXml: preValidar,
    buscarRegrasPorTermo: (q: string, doc: string) => buscarRegrasPorTermo(adminClient, q, doc || 'nfe', isReviewer),
    buscarRespostasVerificadas: async (q: string) => {
      const { data, error } = await adminClient.rpc('buscar_duvidas', { p_q: q, p_limit: 3 });
      // Sem a tabela (migration 014), segue sem respostas verificadas.
      if (error) return { respostas: [], error: null };
      return {
        respostas: ((data || []) as any[]).filter((d) => Number(d.rank) >= 0.05)
          .map((d) => ({ pergunta: String(d.pergunta || ''), resposta: String(d.resposta || '') })),
        error: null,
      };
    },
    // Web: Tavily (TAVILY_API_KEY) ou o buscador próprio (BUSCADOR_URL).
    ...(buscarWebPronto ? { buscarWeb: buscarWebPronto } : Deno.env.get('TAVILY_API_KEY') || Deno.env.get('BUSCADOR_URL') ? {
      buscarWeb: async (q: string) => {
        const tavily = Deno.env.get('TAVILY_API_KEY');
        if (tavily) return buscarNoTavily(tavily, q);
        try {
          const b = await buscarNoBuscador(Deno.env.get('BUSCADOR_URL')!, q);
          return { resultados: b.trechos.map((t) => ({ titulo: t.titulo, url: t.url, trecho: t.trecho })), error: null };
        } catch (err) {
          return { resultados: [], error: err instanceof Error ? err.message : 'falha no buscador' };
        }
      },
    } : {}),
  };
}

async function lookupRejectionRules(
  adminClient: SupabaseClient,
  codigo: string,
  docType: string,
  isReviewer: boolean,
): Promise<{ regras: any[]; error: string | null }> {
  let query = adminClient
    .from('rejection_code_catalog')
    .select(
      'id, codigo_rejeicao, doc_type, mensagem_oficial, regra_validacao, modelos, aplicacao, descricao_regra, explicacao, created_at, ' +
        'source:legal_sources(id, titulo, codigo_documento, versao_documento, data_publicacao, arquivo_original_url, pii_review_status)',
    )
    .eq('codigo_rejeicao', codigo)
    .eq('vigente', true)
    .order('created_at', { ascending: false })
    .limit(50);
  if (docType) query = query.eq('doc_type', docType);

  const { data, error } = await query;
  if (error) return { regras: [], error: error.message };

  // Uma entrada por regra (a mesma regra vem repetida para nfe/nfce).
  const seen = new Set<string>();
  const regras = [];
  for (const row of (data || []) as any[]) {
    const src = row.source || null;
    if (src && !isReviewer && !['clean', 'anonymized'].includes(src.pii_review_status)) continue;
    const key = `${src?.id || ''}|${row.regra_validacao || ''}|${row.descricao_regra || row.mensagem_oficial}`;
    if (seen.has(key)) continue;
    seen.add(key);
    regras.push({
      codigo_rejeicao: row.codigo_rejeicao,
      mensagem_oficial: row.mensagem_oficial,
      regra_validacao: row.regra_validacao,
      modelos: row.modelos,
      aplicacao: row.aplicacao,
      descricao_regra: row.descricao_regra || row.explicacao || null,
      doc_types: (data as any[])
        .filter((r) => r.codigo_rejeicao === row.codigo_rejeicao && (r.source?.id || '') === (src?.id || '') &&
          (r.regra_validacao || '') === (row.regra_validacao || '') &&
          (r.descricao_regra || r.mensagem_oficial) === (row.descricao_regra || row.mensagem_oficial))
        .map((r) => r.doc_type),
      fonte: src
        ? {
            id: src.id,
            titulo: src.titulo,
            codigo_documento: src.codigo_documento,
            versao_documento: src.versao_documento,
            data_publicacao: src.data_publicacao,
            arquivo: src.arquivo_original_url ? `/v1/sources/${src.id}/file` : null,
          }
        : null,
    });
  }
  return { regras, error: null };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const adminClient = createClient(supabaseUrl, serviceKey);

  const url = new URL(req.url);
  // Normalize path so it works regardless of how far upstream the function is mounted.
  // Supabase Edge Functions receive the full path including the function-serving
  // prefix, e.g. "/functions/v1/api-v1/v1/rules" in production, but may also be
  // invoked locally/behind a rewrite as "/api-v1/v1/rules" or just "/v1/rules".
  // Strip everything up to and including the last "/api-v1" segment, then make
  // sure what's left starts with "/v1".
  const apiV1Index = url.pathname.lastIndexOf('/api-v1');
  const rawPath = apiV1Index >= 0
    ? url.pathname.slice(apiV1Index + '/api-v1'.length)
    : url.pathname;
  const path = rawPath.startsWith('/v1') ? rawPath : `/v1${rawPath}`;

  try {
    // Consultas do revisor automático exigem login (sem conta não se consulta).
    // Ficam de fora as rotas que o CAVOK chama por dentro do ERP (/v1/conserto,
    // /v1/pre-validar, /v1/audit e o "Isso resolveu?" do widget), que não têm
    // a sessão de uma pessoa, e a chave de serviço (rotinas internas e prova).
    if (exigeLogin(req.method, path) && !ehChaveDeServico(req, serviceKey)) {
      const { user } = await getAuthContext(req, supabaseUrl, anonKey);
      if (!user) return jsonResponse({ error: 'Entre na sua conta para consultar.', login: true }, 401);
    }

    // 1. GET /v1/validate
    if (req.method === 'GET' && path === '/v1/validate') {
      const campo = url.searchParams.get('campo') || '';
      const docType = url.searchParams.get('doc_type') || 'nfe';
      const ufParam = url.searchParams.get('uf') || '';
      const uf = normalizeUf(ufParam) || '';
      const historico = url.searchParams.get('historico') === 'true';

      if (!campo.trim()) {
        return jsonResponse({ error: 'Parâmetro "campo" é obrigatório.' }, 400);
      }
      if (ufParam && !uf) {
        return jsonResponse({ error: 'Parâmetro "uf" deve ser a sigla de 2 letras.' }, 400);
      }

      // This route is public and uses adminClient (service role, bypasses
      // RLS), so the LGPD gating that legal_sources_public_read enforces at
      // the DB level (pii_review_status IN ('clean','anonymized')) must be
      // re-applied here explicitly, or a not-yet-reviewed source's data would
      // leak through this join regardless of the RLS policy.
      let query = adminClient
        .from('normative_rules')
        .select(`
          id, field_label, correction_suggestion, trecho_citado, confidence_score,
          fonte, doc_type, uf, vigente, updated_at,
          legal_sources!inner (
            id, url, arquivo_original_url, data_publicacao, data_coletada, vigente, titulo, pii_review_status
          )
        `)
        .eq('status', 'approved')
        .eq('vigente', true)
        .eq('doc_type', docType)
        .in('legal_sources.pii_review_status', ['clean', 'anonymized'])
        .ilike('field_label', `%${campo.trim()}%`)
        .order('confidence_score', { ascending: false })
        .limit(1);

      if (uf) {
        query = query.or(`uf.eq.${uf},uf.is.null`);
      }

      const { data: rules, error } = await query;
      if (error) return jsonResponse({ error: error.message }, 500);
      if (!rules || rules.length === 0) {
        return jsonResponse({ found: false, campo, sugestao: null, base_legal: null });
      }

      const r = rules[0] as any;
      const src = r.legal_sources;
      const responseBody: Record<string, unknown> = {
        found: true,
        rule_id: r.id,
        campo: r.field_label,
        sugestao: r.correction_suggestion,
        base_legal: {
          fonte: r.fonte,
          trecho_citado: r.trecho_citado,
          url_original: src?.url || null,
          // The storage bucket is private now (see migration 007), so the raw
          // arquivo_original_url is no longer directly fetchable. Point to the
          // signed-URL route instead, which re-checks PII review status.
          arquivo_armazenado: src?.arquivo_original_url && src?.id ? `/v1/sources/${src.id}/file` : null,
          data_publicacao: src?.data_publicacao || null,
          data_coletada: src?.data_coletada || null,
          confidence_score: Number(r.confidence_score),
          vigente: Boolean(src?.vigente && r.vigente),
        },
      };

      if (historico) {
        const { data: versions } = await adminClient
          .from('rule_versions')
          .select('version_number, source_id, trecho_citado, confidence_score, status, diff, created_at')
          .eq('rule_id', r.id)
          .order('version_number', { ascending: false });
        responseBody.historico = versions || [];
      }

      // Numeric validation when operation values are provided
      const valorOperacao = Number(url.searchParams.get('valor_operacao') || 0);
      const impostoInformadoRaw = url.searchParams.get('imposto_informado');
      const dataEmissao = url.searchParams.get('data_emissao') || new Date().toISOString().slice(0, 10);
      if (!isIsoDate(dataEmissao)) {
        return jsonResponse({ error: 'Parâmetro "data_emissao" deve estar no formato AAAA-MM-DD.' }, 400);
      }
      const ncm = (url.searchParams.get('ncm') || '').replace(/\./g, '');
      const ufDestino = (url.searchParams.get('uf_destino') || uf || '').toUpperCase();
      const tributo = (url.searchParams.get('tributo') || 'ICMS').toUpperCase();

      if (valorOperacao > 0 && impostoInformadoRaw !== null) {
        const impostoInformado = Number(impostoInformadoRaw);
        let tpQuery = adminClient
          .from('tax_parameters')
          .select('*, legal_sources!inner(titulo, url, arquivo_original_url, vigente)')
          .eq('status', 'approved')
          .eq('tributo', tributo)
          .lte('vigencia_inicio', dataEmissao)
          .or(`vigencia_fim.is.null,vigencia_fim.gte.${dataEmissao}`)
          .order('vigencia_inicio', { ascending: false })
          .limit(1);

        if (ufDestino) tpQuery = tpQuery.eq('uf', ufDestino);
        if (ncm) tpQuery = tpQuery.eq('ncm', ncm);

        const { data: taxParams } = await tpQuery;
        if (taxParams && taxParams.length > 0) {
          const tp = taxParams[0] as any;
          const tipoFormula: FormulaTipo = tp.mva > 0
            ? 'substituicao_tributaria'
            : tp.percentual_diferimento > 0
            ? 'diferimento_parcial'
            : 'simples';

          let valorEsperado: number;
          try {
            valorEsperado = calculateExpectedTax({
              valorOperacao,
              aliquota: Number(tp.aliquota_interna || 0),
              aliquotaFcp: Number(tp.aliquota_fcp || 0),
              reducaoBc: Number(tp.reducao_bc || 0),
              tipoFormula,
              mva: Number(tp.mva || 0),
              percentualDiferimento: Number(tp.percentual_diferimento || 0),
            });
          } catch (calcErr) {
            // A malformed tax_parameters row (e.g. a typo'd percentage) should
            // surface as a clear, actionable error rather than a 500 or a
            // nonsensical negative "valor esperado" diagnosis.
            return jsonResponse({
              error: `Parâmetro fiscal cadastrado para ${tributo} em ${dataEmissao} está fora da faixa válida: ${
                calcErr instanceof Error ? calcErr.message : String(calcErr)
              }`,
            }, 422);
          }

          const diverge = Math.abs(valorEsperado - impostoInformado) > 0.01;
          responseBody.validacao_numerica = {
            divergencia: diverge,
            valor_esperado: valorEsperado,
            valor_informado: impostoInformado,
            diagnostico: diverge
              ? `Divergência de ${tributo}: esperado R$ ${valorEsperado.toFixed(2)} (alíquota ${tp.aliquota_interna}% + FCP ${tp.aliquota_fcp}%, redução BC ${tp.reducao_bc}%), informado R$ ${impostoInformado.toFixed(2)}.`
              : `Cálculo de ${tributo} em conformidade com a norma vigente em ${dataEmissao}.`,
            base_legal: {
              fonte: tp.legal_sources?.titulo,
              trecho_citado: tp.trecho_citado,
              vigencia_inicio: tp.vigencia_inicio,
              vigencia_fim: tp.vigencia_fim,
              url_original: tp.legal_sources?.url,
            },
          };
        }
      }

      return jsonResponse(responseBody);
    }

    // 1b. POST /v1/validate — SEFAZ raw error dilution + Focus payload inspection
    if (req.method === 'POST' && path === '/v1/validate') {
      // Login is required (checked above); we record the user as the owner of the resulting
      // validation_feedback row so /v1/validate/:id/client-summary can later
      // verify ownership instead of being open to anyone with the id.
      const { user: validateUser } = await getAuthContext(req, supabaseUrl, anonKey);
      const body = await readJsonObject(req);
      if (!body) return jsonResponse({ error: 'Corpo da requisição deve ser um objeto JSON.' }, 400);
      const erroSefaz = String(body.erro_sefaz || '');
      const payload = body.payload && typeof body.payload === 'object' ? body.payload : {};
      if (!erroSefaz.trim() && Object.keys(payload).length === 0) {
        return jsonResponse({ error: 'Informe "erro_sefaz" e/ou "payload".' }, 400);
      }
      if (erroSefaz.length > 20000) {
        return jsonResponse({ error: 'Campo "erro_sefaz" longo demais (máximo de 20.000 caracteres).' }, 400);
      }
      const docType = String(body.doc_type || 'nfe').toLowerCase();
      if (!DOC_TYPES.has(docType)) {
        return jsonResponse({ error: `doc_type inválido (use: ${[...DOC_TYPES].join(', ')}).` }, 400);
      }
      const dataEmissao = String(body.data_emissao || new Date().toISOString().slice(0, 10));
      if (!isIsoDate(dataEmissao)) {
        return jsonResponse({ error: 'Campo "data_emissao" deve estar no formato AAAA-MM-DD.' }, 400);
      }
      const uf = body.uf ? normalizeUf(body.uf) : null;
      if (body.uf && !uf) {
        return jsonResponse({ error: 'Campo "uf" deve ser a sigla de 2 letras.' }, 400);
      }
      const supportCaseId = body.support_case_id ? String(body.support_case_id) : null;

      const extracted = extractSefazRejection(erroSefaz);
      const codigo = extracted.codigo_rejeicao;
      const parserConfidence = codigo ? 0.9 : 0.25;

      const { data: catalogEntry } = codigo
        ? await adminClient
            .from('rejection_code_catalog')
            .select('id, codigo_rejeicao, mensagem_oficial, grupo_campo, explicacao, source_id')
            .eq('codigo_rejeicao', codigo)
            .eq('doc_type', docType)
            .eq('vigente', true)
            .order('versao', { ascending: false })
            .limit(1)
            .maybeSingle()
        : { data: null };

      // Temporal filtering by data_emissao on focus_field_mapping
      let candidateFields: any[] = [];
      if (codigo) {
        const { data: mappings } = await adminClient
          .from('focus_field_mapping')
          .select('*, legal_sources(url, titulo)')
          .eq('doc_type', docType)
          .lte('vigencia_inicio', dataEmissao)
          .or(`vigencia_fim.is.null,vigencia_fim.gte.${dataEmissao}`)
          .contains('rejection_codes_relacionados', [codigo])
          .order('mapping_confidence', { ascending: false })
          .limit(5);
        candidateFields = mappings || [];
      }

      const primary = candidateFields[0] || null;
      const fieldPath = primary?.focus_field_path || 'items[0].cfop';
      const valorAtual = getPayloadValueByPath(payload, fieldPath) ?? null;

      // Translate via tax_concept_glossary. Only add the xml-tag clause when we
      // actually have a tag to match — an empty string would still only match
      // rows with an empty sinonimo_xml_tag, but omitting it entirely is clearer
      // and avoids depending on that column ever allowing empty values.
      const xmlTagEquivalente = primary?.xml_tag_equivalente || null;
      const glossaryOrFilter = xmlTagEquivalente
        ? `sinonimo_focus_field.eq.${quoteFilterValue(fieldPath)},sinonimo_xml_tag.eq.${quoteFilterValue(xmlTagEquivalente)}`
        : `sinonimo_focus_field.eq.${quoteFilterValue(fieldPath)}`;
      const { data: glossaryMatch } = await adminClient
        .from('tax_concept_glossary')
        .select('conceito_canonico, sinonimo_cavok, sinonimo_focus_field, sinonimo_xml_tag')
        .eq('doc_type', docType)
        .eq('status', 'approved')
        .or(glossaryOrFilter)
        .limit(1)
        .maybeSingle();

      // Only look up a linked rule when we actually extracted a rejection code.
      // Without this guard, an empty/`null` codigo turns the ilike pattern into
      // '%%', which matches every row and would attach an arbitrary, unrelated
      // legal basis whenever the parser fails to recognize the SEFAZ error.
      const { data: linkedRule } = codigo
        ? await adminClient
            .from('normative_rules')
            .select('id, fonte, trecho_citado, confidence_score, legal_sources!inner(id, url, arquivo_original_url, data_publicacao, data_coletada, vigente, pii_review_status)')
            .eq('status', 'approved')
            .eq('vigente', true)
            .eq('doc_type', docType)
            .in('legal_sources.pii_review_status', ['clean', 'anonymized'])
            .ilike('codigo_rejeicao', `%${codigo}%`)
            .limit(1)
            .maybeSingle()
        : { data: null };

      // Record coverage gap when falling back to generic (no rule and no mapping)
      if (!primary && !linkedRule) {
        await adminClient.from('coverage_gaps').insert({
          codigo_rejeicao: codigo,
          doc_type: docType,
          uf,
          campo_suspeito: primary?.focus_field_path || null,
          support_case_id: supportCaseId,
        });
      }

      // Compute feedback_stats for attendant confidence panel
      let feedbackStats = { total_uses: 0, resolved_rate: 0, ainda_em_validacao: true };
      if (primary?.id) {
        const { data: fbRows } = await adminClient
          .from('validation_feedback')
          .select('outcome')
          .eq('focus_mapping_id', primary.id);
        const total = fbRows?.length || 0;
        const resolved = fbRows?.filter((r: any) => r.outcome === 'resolved').length || 0;
        feedbackStats = {
          total_uses: total,
          resolved_rate: total > 0 ? Number((resolved / total).toFixed(2)) : 0,
          ainda_em_validacao: total < 3,
        };
      }

      const explicacao =
        primary?.condicional_regra ||
        primary?.descricao ||
        catalogEntry?.explicacao ||
        extracted.mensagem_raw;

      const { data: fbInserted } = await adminClient
        .from('validation_feedback')
        .insert({
          doc_type: docType,
          codigo_rejeicao: codigo,
          campo_json_focus: fieldPath,
          valor_atual: valorAtual !== null ? String(valorAtual) : null,
          diagnostico: explicacao,
          erro_bruto_original: erroSefaz,
          parser_confidence: parserConfidence,
          focus_mapping_id: primary?.id || null,
          rule_id: linkedRule?.id || null,
          rejection_catalog_id: catalogEntry?.id || null,
          documentation_source_id: primary?.documentation_source_id || null,
          created_by: validateUser?.id || null,
        })
        .select('id')
        .single();

      // Referências das bases externas (WebMania, Focus, SVRS). Falha aqui não
      // derruba a validação: a resposta só vem sem o bloco.
      let referencias = null;
      try {
        referencias = await buscarReferencias(adminClient, {
          codigo,
          docType,
          texto: erroSefaz.slice(0, 2000),
          mensagemOficial: catalogEntry?.mensagem_oficial || null,
        });
      } catch (_) {
        referencias = null;
      }

      return jsonResponse({
        validation_id: fbInserted?.id || null,
        referencias,
        erro_bruto_interpretado: {
          codigo_rejeicao: codigo,
          mensagem_oficial: catalogEntry?.mensagem_oficial || extracted.mensagem_raw,
        },
        diagnostico: {
          campo_json_focus: fieldPath,
          conceito_canonico: glossaryMatch?.conceito_canonico || null,
          valor_atual: valorAtual,
          explicacao,
          mapping_confidence: primary ? Number(primary.mapping_confidence) : 0.3,
          alerta_revisao_mapeamento: primary ? Number(primary.mapping_confidence) < 0.6 : true,
          feedback_stats: feedbackStats,
          fonte_documentacao_focus: primary?.legal_sources?.url || null,
          onde_corrigir_cavok: primary?.onde_corrigir_cavok || null,
        },
        base_legal: linkedRule
          ? (() => {
              const linkedSrc = (linkedRule as any).legal_sources || {};
              return {
                fonte: linkedRule.fonte,
                trecho_citado: linkedRule.trecho_citado,
                confidence_score: Number(linkedRule.confidence_score),
                // Pick fields explicitly instead of spreading legal_sources:
                // spreading would leak the internal pii_review_status field
                // and expose the now-dead direct storage URL (bucket is
                // private — see migration 007). The original file, when
                // present, is reachable only through the signed-URL route.
                url: linkedSrc.url || null,
                data_publicacao: linkedSrc.data_publicacao || null,
                data_coletada: linkedSrc.data_coletada || null,
                vigente: linkedSrc.vigente ?? null,
                arquivo_armazenado: linkedSrc.arquivo_original_url && linkedSrc.id
                  ? `/v1/sources/${linkedSrc.id}/file`
                  : null,
              };
            })()
          : null,
      });
    }

    // 2. GET /v1/rules
    if (req.method === 'GET' && path === '/v1/rules') {
      const esfera = url.searchParams.get('esfera');
      const uf = url.searchParams.get('uf');
      const fonteTipo = url.searchParams.get('fonte_tipo');
      const q = url.searchParams.get('q');
      const page = Math.max(1, Number(url.searchParams.get('page') || 1));
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 20)));
      const from = (page - 1) * limit;
      const to = from + limit - 1;

      const { userClient } = await getAuthContext(req, supabaseUrl, anonKey);
      let query = userClient
        .from('normative_rules')
        .select('*, legal_sources(url, arquivo_original_url, data_publicacao, data_coletada, vigente)', { count: 'exact' })
        .order('updated_at', { ascending: false })
        .range(from, to);

      if (esfera && esfera !== 'Todas') query = query.eq('esfera', esfera);
      if (uf && uf !== 'Todas') query = query.eq('uf', uf.toUpperCase());
      if (fonteTipo && fonteTipo !== 'Todos') query = query.eq('fonte_tipo', fonteTipo);
      if (q) {
        // User input inside a PostgREST .or() string must be quoted, or ',',
        // '(' and ')' are parsed as filter syntax (500 / extra OR clauses).
        const pattern = ilikeContains(q);
        query = query.or(
          `field_label.ilike.${pattern},fonte.ilike.${pattern},rule_desc.ilike.${pattern},codigo_rejeicao.ilike.${pattern}`,
        );
      }

      const { data, count, error } = await query;
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ data: data || [], page, limit, total: count || 0 });
    }

    // 3. GET /v1/rules/:id/history
    const historyMatch = path.match(/^\/v1\/rules\/([0-9a-fA-F-]+)\/history$/);
    if (req.method === 'GET' && historyMatch) {
      const ruleId = historyMatch[1];

      // Mirrors the intent of the rule_versions_read RLS policy: the public can
      // only see version history for rules that are approved and in force;
      // everything else (pending_review/rejected, including the diff/review
      // trail) is restricted to revisor/admin. This route uses adminClient
      // (service role, bypasses RLS), so the check must be done here explicitly.
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      const isReviewer = !!user && ['revisor', 'admin'].includes(role);

      if (!isReviewer) {
        const { data: rule } = await adminClient
          .from('normative_rules')
          .select('id, status, vigente')
          .eq('id', ruleId)
          .maybeSingle();
        if (!rule || rule.status !== 'approved' || !rule.vigente) {
          return jsonResponse({ error: 'Acesso restrito a revisor ou admin.' }, 403);
        }
      }

      const { data, error } = await adminClient
        .from('rule_versions')
        .select('*')
        .eq('rule_id', ruleId)
        .order('version_number', { ascending: false });
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ rule_id: ruleId, versions: data || [] });
    }

    // 4. GET /v1/sources/search?q=
    if (req.method === 'GET' && path === '/v1/sources/search') {
      const q = (url.searchParams.get('q') || '').trim();
      if (!q) return jsonResponse({ error: 'Parâmetro "q" é obrigatório.' }, 400);

      // Public route using adminClient (service role, bypasses RLS): must
      // replicate legal_sources_public_read's PII gating in code for
      // non-reviewers, or unreviewed sources with incidental PII would leak.
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      const isReviewer = !!user && ['revisor', 'admin'].includes(role);

      let searchQuery = adminClient
        .from('legal_sources')
        .select('id, url, tipo_fonte, esfera, uf, titulo, data_publicacao, data_coletada, vigente, status_validacao, arquivo_original_url')
        .textSearch('texto_tsv', q, { config: 'portuguese', type: 'websearch' })
        .limit(25);
      if (!isReviewer) {
        searchQuery = searchQuery.in('pii_review_status', ['clean', 'anonymized']);
      }

      const { data, error } = await searchQuery;
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ query: q, results: data || [] });
    }

    // 5. GET /v1/sources/:id
    const sourceMatch = path.match(/^\/v1\/sources\/([0-9a-fA-F-]+)$/);
    if (req.method === 'GET' && sourceMatch) {
      const sourceId = sourceMatch[1];

      // Same PII gating as above — this route also uses adminClient.
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      const isReviewer = !!user && ['revisor', 'admin'].includes(role);

      const { data, error } = await adminClient
        .from('legal_sources')
        .select('*')
        .eq('id', sourceId)
        .single();
      if (error) return jsonResponse({ error: error.message }, 404);
      if (!isReviewer && !['clean', 'anonymized'].includes(data.pii_review_status)) {
        return jsonResponse({ error: 'Fonte ainda em revisão de PII.' }, 403);
      }
      return jsonResponse(data);
    }

    // 5b. GET /v1/sources/:id/file — signed URL to the original PDF/HTML.
    // The 'legal-sources' storage bucket's read policy is now restricted to
    // revisor/admin (migration 007), since storage.objects has no column to
    // gate per-object on pii_review_status the way the table-level RLS does.
    // Public access to the original file is served here instead, after the
    // same PII-review check used for the source record itself.
    const sourceFileMatch = path.match(/^\/v1\/sources\/([0-9a-fA-F-]+)\/file$/);
    if (req.method === 'GET' && sourceFileMatch) {
      const sourceId = sourceFileMatch[1];
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      const isReviewer = !!user && ['revisor', 'admin'].includes(role);

      const { data: source, error: srcError } = await adminClient
        .from('legal_sources')
        .select('arquivo_original_url, pii_review_status')
        .eq('id', sourceId)
        .single();
      if (srcError || !source) return jsonResponse({ error: 'Fonte não encontrada.' }, 404);
      if (!isReviewer && !['clean', 'anonymized'].includes(source.pii_review_status)) {
        return jsonResponse({ error: 'Fonte ainda em revisão de PII.' }, 403);
      }
      if (!source.arquivo_original_url) {
        return jsonResponse({ error: 'Esta fonte não possui arquivo original armazenado.' }, 404);
      }

      const storagePath = source.arquivo_original_url.split('/legal-sources/')[1];
      if (!storagePath) {
        return jsonResponse({ error: 'Caminho de armazenamento inválido.' }, 500);
      }
      const { data: signed, error: signError } = await adminClient.storage
        .from('legal-sources')
        .createSignedUrl(storagePath, 300);
      if (signError || !signed) {
        return jsonResponse({ error: signError?.message || 'Erro ao gerar URL assinada.' }, 500);
      }
      return jsonResponse({ url: signed.signedUrl, expires_in_seconds: 300 });
    }

    // 5c. GET /v1/notas-tecnicas?q=&doc_type=&vigente=&page=&limit=
    // Catálogo de Notas Técnicas sincronizado dos portais oficiais
    // (supabase/scripts/sync-notas-tecnicas.ts). O PDF abre por
    // /v1/sources/:id/file (URL assinada, bucket privado).
    if (req.method === 'GET' && path === '/v1/notas-tecnicas') {
      const q = (url.searchParams.get('q') || '').trim();
      const docType = (url.searchParams.get('doc_type') || '').toLowerCase();
      const vigenteParam = url.searchParams.get('vigente') ?? 'true';
      const page = Math.max(1, Number(url.searchParams.get('page') || 1) || 1);
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 50) || 50));
      if (docType && !DOC_TYPES.has(docType)) {
        return jsonResponse({ error: `doc_type inválido (use: ${[...DOC_TYPES].join(', ')}).` }, 400);
      }

      // adminClient (service role): replica em código o filtro de PII da RLS.
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      const isReviewer = !!user && ['revisor', 'admin'].includes(role);

      let query = adminClient
        .from('legal_sources')
        .select(
          'id, titulo, codigo_documento, versao_documento, data_publicacao, descricao, doc_types, orgao_emissor, url, vigente, arquivo_bytes, arquivo_original_url, data_coletada',
          { count: 'exact' },
        )
        .eq('tipo_fonte', 'Notas Técnicas')
        .order('data_publicacao', { ascending: false, nullsFirst: false })
        .order('codigo_documento', { ascending: false })
        .range((page - 1) * limit, page * limit - 1);
      if (vigenteParam !== 'todas') query = query.eq('vigente', vigenteParam !== 'false');
      if (docType) query = query.contains('doc_types', [docType]);
      if (q) {
        const pattern = ilikeContains(q);
        query = query.or(`titulo.ilike.${pattern},codigo_documento.ilike.${pattern},descricao.ilike.${pattern}`);
      }
      if (!isReviewer) query = query.in('pii_review_status', ['clean', 'anonymized']);

      const { data, count, error } = await query;
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({
        data: (data || []).map(({ arquivo_original_url, ...nt }) => ({
          ...nt,
          arquivo: arquivo_original_url ? `/v1/sources/${nt.id}/file` : null,
        })),
        page,
        limit,
        total: count || 0,
      });
    }

    // 5c2. GET /v1/notas-tecnicas/:id/diff?doc_type= — o que mudou nas regras
    // de validação desta NT em relação à versão anterior que está na base.
    const diffMatch = path.match(/^\/v1\/notas-tecnicas\/([0-9a-f-]{36})\/diff$/);
    if (req.method === 'GET' && diffMatch) {
      const docType = (url.searchParams.get('doc_type') || '').toLowerCase();
      if (docType && !DOC_TYPES.has(docType)) {
        return jsonResponse({ error: `doc_type inválido (use: ${[...DOC_TYPES].join(', ')}).` }, 400);
      }
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      const isReviewer = !!user && ['revisor', 'admin'].includes(role);
      const COLS = 'id, titulo, codigo_documento, versao_documento, doc_types, data_publicacao, vigente, pii_review_status';
      const visivel = (f: { pii_review_status?: string }) => isReviewer || ['clean', 'anonymized'].includes(String(f.pii_review_status));

      const { data: atual, error: e1 } = await adminClient
        .from('legal_sources').select(COLS).eq('id', diffMatch[1]).eq('tipo_fonte', 'Notas Técnicas').maybeSingle();
      if (e1) return jsonResponse({ error: e1.message }, 500);
      if (!atual || !visivel(atual)) return jsonResponse({ error: 'Nota Técnica não encontrada.' }, 404);

      const { data: cands, error: e2 } = await adminClient
        .from('legal_sources').select(COLS).eq('tipo_fonte', 'Notas Técnicas').eq('codigo_documento', atual.codigo_documento);
      if (e2) return jsonResponse({ error: e2.message }, 500);
      const anterior = escolherAnterior(atual as FonteNt, ((cands || []).filter(visivel)) as FonteNt[]);
      const resumo = (f: Record<string, unknown> | null) => f && {
        id: f.id, titulo: f.titulo, codigo_documento: f.codigo_documento, versao_documento: f.versao_documento,
        data_publicacao: f.data_publicacao, vigente: f.vigente,
      };
      if (!anterior) {
        return jsonResponse({ atual: resumo(atual), anterior: null, incluidas: [], removidas: [], alteradas: [], iguais: 0 });
      }

      const regras = async (sourceId: string) => {
        let q = adminClient.from('rejection_code_catalog')
          .select('doc_type, codigo_rejeicao, regra_validacao, mensagem_oficial, descricao_regra, aplicacao')
          .eq('source_id', sourceId).range(0, 4999);
        if (docType) q = q.eq('doc_type', docType);
        const { data, error } = await q;
        if (error) throw new Error(error.message);
        return (data || []) as RegraNt[];
      };
      try {
        const [antes, depois] = await Promise.all([regras(anterior.id), regras(atual.id)]);
        return jsonResponse({ atual: resumo(atual), anterior: resumo(anterior as unknown as Record<string, unknown>), ...diffRegras(antes, depois) });
      } catch (err) {
        return jsonResponse({ error: (err as Error).message }, 500);
      }
    }

    // 5d. GET /v1/rejections/:codigo?doc_type= — regra oficial (NT) por cStat.
    const rejectionMatch = path.match(/^\/v1\/rejections\/([^/]+)$/);
    if (req.method === 'GET' && rejectionMatch) {
      const codigo = decodeURIComponent(rejectionMatch[1]).toUpperCase();
      if (!/^(\d{3,4}|E\d{4})$/.test(codigo)) return jsonResponse({ error: 'Código de rejeição deve ter 3 ou 4 dígitos (NFS-e Nacional: E1234).' }, 400);
      const docType = (url.searchParams.get('doc_type') || '').toLowerCase();
      if (docType && !DOC_TYPES.has(docType)) {
        return jsonResponse({ error: `doc_type inválido (use: ${[...DOC_TYPES].join(', ')}).` }, 400);
      }
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      const isReviewer = !!user && ['revisor', 'admin'].includes(role);

      const { regras, error } = await lookupRejectionRules(adminClient, codigo, docType, isReviewer);
      if (error) return jsonResponse({ error }, 500);
      return jsonResponse({ codigo_rejeicao: codigo, regras });
    }

    // 5d. GET /v1/referencias?codigo=1001&doc_type=nfe&texto=... — o que as
    // bases externas raspadas dizem sobre o erro: explicação e solução
    // (WebMania), campos XML citados (Focus NFe), cClassTrib e cIndOp
    // (tabelas SVRS) e municípios da NFS-e. Público, como /v1/rejections.
    if (req.method === 'GET' && path === '/v1/referencias') {
      const codigo = (url.searchParams.get('codigo') || '').trim().toUpperCase() || null;
      if (codigo && !/^(\d{3,4}|E\d{4})$/.test(codigo)) return jsonResponse({ error: 'Código de rejeição deve ter 3 ou 4 dígitos (NFS-e Nacional: E1234).' }, 400);
      const docType = (url.searchParams.get('doc_type') || 'nfe').toLowerCase();
      if (!DOC_TYPES.has(docType)) {
        return jsonResponse({ error: `doc_type inválido (use: ${[...DOC_TYPES].join(', ')}).` }, 400);
      }
      const texto = (url.searchParams.get('texto') || '').slice(0, 2000);
      if (!codigo && !texto.trim()) return jsonResponse({ error: 'Informe "codigo" e/ou "texto".' }, 400);
      const referencias = await buscarReferencias(adminClient, { codigo, docType, texto });
      return jsonResponse({ codigo_rejeicao: codigo, doc_type: docType, referencias });
    }

    // 5e. POST /v1/ask — modo "Perguntar": responde com o que a base diz,
    // sem gerar texto. Junta (a) as regras oficiais dos códigos de rejeição
    // citados e (b) os trechos das NTs/normas que mais casam com a pergunta,
    // com fonte e página. Público, como /v1/validate; revisor também vê
    // fontes ainda em revisão de PII.
    // POST /v1/audit — pré-validação para o ERP, antes de transmitir.
    // Recebe { xml } (NF-e/NFC-e ou retorno da SEFAZ) ou { json } (Focus NFe v2).
    // Só cálculo local: não grava nada e não exige login.
    if (req.method === 'POST' && path === '/v1/audit') {
      const LIMITE = 5 * 1024 * 1024;
      const len = Number(req.headers.get('content-length') || 0);
      if (len > LIMITE) return jsonResponse({ error: 'Conteúdo maior que 5 MB.' }, 413);
      // Sem Content-Length (envio em partes), mede o que chegou de fato.
      const bruto = await lerAteLimite(req, LIMITE);
      if (bruto === null) return jsonResponse({ error: 'Conteúdo maior que 5 MB.' }, 413);
      let body: Record<string, any> | null = null;
      try {
        const v = JSON.parse(bruto);
        body = v && typeof v === 'object' && !Array.isArray(v) ? v : null;
      } catch { body = null; }
      if (!body) return jsonResponse({ error: 'Envie um JSON com o campo "xml" (texto do XML) ou "json" (objeto Focus NFe v2).' }, 400);
      const resultado = auditPayload(body);
      return jsonResponse(resultado.body, resultado.status);
    }

    // GET /v1/calendario — datas de implantação das regras (homologação e
    // produção), lidas do texto oficial das NTs vigentes. Público.
    if (req.method === 'GET' && path === '/v1/calendario') {
      const docType = (url.searchParams.get('doc_type') || '').toLowerCase().trim();
      if (docType && !DOC_TYPES.has(docType)) {
        return jsonResponse({ error: `doc_type inválido (use: ${[...DOC_TYPES].join(', ')}).` }, 400);
      }
      let q = adminClient
        .from('rejection_code_catalog')
        .select('doc_type, codigo_rejeicao, regra_validacao, descricao_regra, legal_sources(codigo_documento, versao_documento)')
        .eq('vigente', true)
        .filter('descricao_regra', 'imatch', '(homologa|produ).{0,80}[0-9]{2}/[0-9]{2}/[0-9]{4}')
        .limit(2000);
      if (docType) q = q.eq('doc_type', docType);
      const { data, error } = await q;
      if (error) return jsonResponse({ error: error.message }, 500);
      // deno-lint-ignore no-explicit-any
      const linhas = (data || []).map((r: any) => ({
        doc_type: r.doc_type,
        codigo_rejeicao: r.codigo_rejeicao,
        regra_validacao: r.regra_validacao,
        descricao_regra: r.descricao_regra,
        nt: r.legal_sources?.codigo_documento || null,
        versao: r.legal_sources?.versao_documento || null,
      }));
      return jsonResponse({ eventos: montarCalendario(linhas) });
    }

    if (req.method === 'GET' && path === '/v1/professor') {
      return new Response(JSON.stringify(executarCicloProfessor()), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (req.method === 'POST' && path === '/v1/ask') {
      const body = await readJsonObject(req);
      if (!body) return jsonResponse({ error: 'Envie um JSON com o campo "pergunta".' }, 400);
      const pergunta = typeof body.pergunta === 'string' ? body.pergunta.trim() : '';
      if (pergunta.length < 2) return jsonResponse({ error: 'Escreva a pergunta (pelo menos 2 caracteres).' }, 400);
      if (pergunta.length > 2000) return jsonResponse({ error: 'Pergunta longa demais (máximo de 2.000 caracteres).' }, 400);
      const docType = typeof body.doc_type === 'string' ? body.doc_type.toLowerCase().trim() : '';
      if (docType && !DOC_TYPES.has(docType)) {
        return jsonResponse({ error: `doc_type inválido (use: ${[...DOC_TYPES].join(', ')}).` }, 400);
      }
      // Sem doc_type escolhido, o tipo vem da pergunta. Se ela não cita
      // documento, vale NF-e, salvo quando o código citado só existe em outro
      // (ex.: 684 é de MDF-e). Evita regras de BP-e/CT-e numa dúvida de NF-e.
      const limite = Math.min(10, Math.max(1, Number(body.limite) || 6));

      const conv = lerConversa(body.conversa);
      conv.linhas = [...lerContextoJson(body.json_resumo), ...conv.linhas];
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      const isReviewer = !!user && ['revisor', 'admin'].includes(role);
      // A prova de qualidade (avaliacao/ia) escolhe o modelo e pula o cache.
      // Só a chave de serviço ou um admin podem pedir isso.
      const servico = ehChaveDeServico(req, serviceKey);
      const avaliacao = (servico || role === 'admin') ? lerOpcoesAvaliacao(body.avaliacao, servico) : null;
      // "Refazer resposta" (revisor ou admin): apaga a resposta da IA guardada
      // para esta pergunta e pede uma nova, em vez de esperar os 7 dias do cache.
      if (body.refazer === true && !isReviewer) {
        return jsonResponse({ error: 'Só revisor ou admin pode refazer uma resposta.' }, 403);
      }
      let refeitas = 0;
      if (body.refazer === true) {
        const { data: apagadas, error: apagarErro } = await adminClient.from('ia_respostas')
          .delete().eq('pergunta', pergunta).select('chave');
        if (apagarErro) return jsonResponse({ error: 'Não foi possível apagar a resposta guardada. Tente de novo.' }, 503);
        refeitas = (apagadas || []).length;
      }
      const opcoesIA = avaliacao || (body.refazer === true ? { semCache: true, semCota: false } : null);
      const r = await responderPergunta(adminClient, {
        pergunta, docType, limite, isReviewer, userId: user?.id || null, iaDesligada: body.ia === false, avaliacao: opcoesIA,
        conversa: conv.linhas, perguntasAnteriores: conv.perguntas,
      });
      if (r.status === 200 && !avaliacao) await registrarSeSemBase(adminClient, r.body);
      if (r.status === 200 && body.refazer === true) r.body.refeita = { apagadas: refeitas };
      return jsonResponse(r.body, r.status);
    }

    // POST /v1/consultor — consultor fiscal autônomo (em teste). Roda as
    // ferramentas que a pergunta pede (regra da rejeição, normas, validação
    // do XML, cálculo) e responde só com o que elas trouxeram, com as fontes.
    // Sem base, busca na web; sem nada coerente, devolve "erro". Exige login; fica desligado até
    // CONSULTOR_ATIVO=1, salvo para admin e para a prova de qualidade.
    if (req.method === 'POST' && path === '/v1/consultor') {
      const LIMITE = 5 * 1024 * 1024;
      if (Number(req.headers.get('content-length') || 0) > LIMITE) return jsonResponse({ error: 'Conteúdo maior que 5 MB.' }, 413);
      const servico = ehChaveDeServico(req, serviceKey);
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      if (!servico && !user) return jsonResponse({ error: 'Entre na sua conta para usar o consultor.' }, 401);
      if (!servico && role !== 'admin' && Deno.env.get('CONSULTOR_ATIVO') !== '1') {
        return jsonResponse({ error: 'O consultor ainda está em teste.' }, 403);
      }
      const bruto = await lerAteLimite(req, LIMITE);
      if (bruto === null) return jsonResponse({ error: 'Conteúdo maior que 5 MB.' }, 413);
      // deno-lint-ignore no-explicit-any
      let body: any = null;
      try { body = JSON.parse(bruto); } catch { body = null; }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return jsonResponse({ error: 'Envie um JSON com "pergunta" e, se quiser, "xml".' }, 400);
      const pergunta = typeof body.pergunta === 'string' ? body.pergunta.trim() : '';
      const xml = typeof body.xml === 'string' ? body.xml.trim() : '';
      if (pergunta.length < 2 && !xml) return jsonResponse({ error: 'Escreva a pergunta (pelo menos 2 caracteres) ou envie o XML.' }, 400);
      if (pergunta.length > 2000) return jsonResponse({ error: 'Pergunta longa demais (máximo de 2.000 caracteres).' }, 400);
      const docType = typeof body.doc_type === 'string' ? body.doc_type.toLowerCase().trim() : '';
      if (docType && !DOC_TYPES.has(docType)) return jsonResponse({ error: `doc_type inválido (use: ${[...DOC_TYPES].join(', ')}).` }, 400);

      const isReviewer = !!user && ['revisor', 'admin'].includes(role);
      const avaliacao = (servico || role === 'admin') ? lerOpcoesAvaliacao(body.avaliacao, servico) : null;
      const deps = depsDoConsultor(adminClient, isReviewer);

      // Só o provedor compatível (Ollama e afins).
      const urlCompat = Deno.env.get('IA_API_URL');
      const keyCompat = Deno.env.get('IA_API_KEY');
      const modelos = avaliacao?.modelo || Deno.env.get('IA_MODELO');
      const temModelo = !!(urlCompat && modelos) && body.ia !== false;
      const chaveUso = user ? `u:${user.id}` : 'anon';
      let cotaUsada = false;
      const chamarModelo = temModelo
        ? async (prompt: string) => {
          if (!avaliacao?.semCota && !cotaUsada) {
            const { data: restante, error } = await adminClient.rpc('consumir_cota_ia', {
              p_chave: chaveUso, p_limite_chave: user ? IA_LIMIT_USER : IA_LIMIT_ANON, p_limite_total: IA_LIMIT_TOTAL,
            });
            if (error) return { resposta: null, modelo: null, motivo: 'indisponivel' };
            if (restante === -1 || restante === -2) return { resposta: null, modelo: null, motivo: 'cota' };
            cotaUsada = true;
          }
          return perguntarCompativelComFormato(urlCompat!, keyCompat || '', modelos!, prompt, FORMATO_CONSULTOR);
        }
        : null;

      const r = await consultar(pergunta || 'Confira este XML.', xml, docType, deps, chamarModelo);
      if (cotaUsada && r.origem !== 'ia') await adminClient.rpc('devolver_cota_ia', { p_chave: chaveUso });
      if (r.origem === 'sem_solucao' && !avaliacao && pergunta) {
        const { error } = await adminClient.rpc('registrar_lacuna', {
          p_pergunta: pergunta, p_doc_type: docType || null, p_codigo: extractRejectionCodes(pergunta)[0] || null, p_tipo: 'sem_base',
        });
        if (error) console.warn('lacunas: não registrou:', error.message);
      }
      return jsonResponse(r);
    }

    // POST /v1/ask/feedback — "Não ajudou" numa resposta do Perguntar. A
    // pergunta entra na fila do que a base não sabe (migration 016).
    if (req.method === 'POST' && path === '/v1/ask/feedback') {
      const body = await readJsonObject(req);
      const pergunta = typeof body?.pergunta === 'string' ? body.pergunta.trim() : '';
      if (pergunta.length < 2 || pergunta.length > 2000) {
        return jsonResponse({ error: 'Envie "pergunta" (2 a 2.000 caracteres) e "resolveu" (true ou false).' }, 400);
      }
      if (typeof body?.resolveu !== 'boolean') return jsonResponse({ error: 'Informe "resolveu": true ou false.' }, 400);
      const docType = typeof body.doc_type === 'string' && DOC_TYPES.has(body.doc_type) ? body.doc_type : null;
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      if (body.resolveu) {
        // "Sim": a conversa e a resposta viram resolução para as próximas
        // perguntas parecidas (migration 026). Sem resposta útil, só agradece.
        const conversaTexto = (Array.isArray(body.conversa) ? body.conversa : []).map((t: any) => String(t?.pergunta || '')).join(' ');
        const nova = user ? lerResolucao(body, extractRejectionCodes(`${conversaTexto} ${pergunta}`)) : null;
        if (!nova) return jsonResponse({ ok: true });
        const { data: id, error } = await adminClient.rpc('registrar_resolucao', {
          p_user_id: user!.id, p_revisor: ['revisor', 'admin'].includes(role), p_pergunta: nova.pergunta,
          p_conversa: nova.conversa, p_resposta: nova.resposta, p_passos: nova.passos, p_doc_type: nova.doc_type,
          p_codigos: nova.codigos, p_source_ids: nova.source_ids, p_fontes: nova.fontes,
        });
        if (error) {
          console.warn('resolucoes: não registrou:', error.message);
          return jsonResponse({ ok: true });
        }
        // A tela que o cliente informou vira sugestão de mapeamento no Painel.
        const telaInf = typeof body.tela === 'string' ? body.tela.trim().slice(0, 120) : '';
        if (telaInf.length >= 2) {
          const { error: eTela } = await adminClient.from('resolucoes_conversa').update({ tela: telaInf }).eq('id', id);
          if (eTela) console.warn('resolucoes: tela não gravada:', eTela.message);
        }
        return jsonResponse({ ok: true, resolucao: { id, aprovada: ['revisor', 'admin'].includes(role) } });
      }
      // "Não" numa resposta que usou resoluções: elas perdem a confirmação.
      const usadas = (Array.isArray(body.resolucoes) ? body.resolucoes : []).map(String)
        .filter((id: string) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 5);
      if (user && usadas.length) {
        const { error } = await adminClient.rpc('desaprovar_resolucoes', { p_user_id: user.id, p_ids: usadas });
        if (error) console.warn('resolucoes: não desaprovou:', error.message);
      }
      const codigo = extractRejectionCodes(pergunta)[0] || null;
      const { error } = await adminClient.rpc('registrar_lacuna', {
        p_pergunta: pergunta, p_doc_type: docType, p_codigo: codigo, p_tipo: 'nao_resolveu',
      });
      if (error) return jsonResponse({ error: 'Não foi possível registrar agora. Tente de novo em instantes.' }, 503);
      return jsonResponse({ ok: true, registrado: true });
    }

    // POST /v1/conserto — rejeição da SEFAZ vista de dentro do CAVOK. Recebe o
    // código (cStat) e a mensagem (xMotivo) do retorno e, opcionalmente, o XML
    // da nota. Devolve o que aconteceu, os passos, os campos do CAVOK a mexer
    // (com a rota da tela) e, com o XML, os valores informados e esperados.
    // Contrato completo em docs/integracao-cavok.md.
    // POST /v1/pre-validar — o CAVOK chama antes de transmitir. Recebe o XML da
    // NF-e/NFC-e (assinado ou não) e devolve se passaria nas regras conferidas,
    // a próxima rejeição provável e as correções com valor certo conhecido.
    if (req.method === 'POST' && path === '/v1/pre-validar') {
      adminClient.rpc('contar_uso', { p_tipo: 'pre_validar' }).then(() => {}, () => {});
      const LIMITE = 5 * 1024 * 1024;
      if (Number(req.headers.get('content-length') || 0) > LIMITE) return jsonResponse({ error: 'Conteúdo maior que 5 MB.' }, 413);
      const bruto = await lerAteLimite(req, LIMITE);
      if (bruto === null) return jsonResponse({ error: 'Conteúdo maior que 5 MB.' }, 413);
      return jsonResponse(...preValidar(bruto));
    }

    if (req.method === 'POST' && path === '/v1/conserto') {
      // Conta o uso (só o tipo, nunca o conteúdo) para o Painel.
      adminClient.rpc('contar_uso', { p_tipo: 'conserto' }).then(() => {}, () => {});
      const LIMITE = 5 * 1024 * 1024;
      if (Number(req.headers.get('content-length') || 0) > LIMITE) return jsonResponse({ error: 'Conteúdo maior que 5 MB.' }, 413);
      const bruto = await lerAteLimite(req, LIMITE);
      if (bruto === null) return jsonResponse({ error: 'Conteúdo maior que 5 MB.' }, 413);
      // deno-lint-ignore no-explicit-any
      let body: any = null;
      try { body = JSON.parse(bruto); } catch { body = null; }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return jsonResponse({ error: 'Envie um JSON com "cStat" (código da rejeição) e "xMotivo" (mensagem da SEFAZ).' }, 400);
      }
      const codigo = String(body.cStat ?? body.codigo ?? '').trim();
      if (!/^[0-9]{3,4}$/.test(codigo)) return jsonResponse({ error: 'Informe "cStat" com o código da rejeição (3 ou 4 dígitos).' }, 400);
      const xMotivo = typeof body.xMotivo === 'string' ? body.xMotivo.replace(/\s+/g, ' ').trim().slice(0, 500) : '';
      const xml = typeof body.xml === 'string' ? body.xml.trim() : '';
      let docType = typeof body.doc_type === 'string' ? body.doc_type.toLowerCase().trim() : '';
      if (docType && !DOC_TYPES.has(docType)) return jsonResponse({ error: `doc_type inválido (use: ${[...DOC_TYPES].join(', ')}).` }, 400);
      if (!docType && xml) docType = /<mod>\s*65\s*<\/mod>/.test(xml) ? 'nfce' : /<(?:CTe|cteProc)\b/.test(xml) ? 'cte' : /<(?:MDFe|mdfeProc)\b/.test(xml) ? 'mdfe' : 'nfe';

      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      const isReviewer = !!user && ['revisor', 'admin'].includes(role);
      const pergunta = `Rejeição ${codigo}${xMotivo ? `: ${xMotivo.replace(/^Rejei[cç][aã]o:?\s*/i, '')}` : ''}`;
      const r = await responderPergunta(adminClient, {
        pergunta, docType: docType || 'nfe', limite: 6, isReviewer, userId: user?.id || null,
        iaDesligada: body.ia === false, avaliacao: null, semExemploDeCalculo: true,
      });
      if (r.status !== 200) return jsonResponse(r.body, r.status);
      await registrarSeSemBase(adminClient, r.body);

      // Com o XML, a auditoria de cálculo diz o valor informado e o esperado.
      // deno-lint-ignore no-explicit-any
      let valores: any[] = [];
      let xmlErro: string | null = null;
      if (xml && (docType === 'nfe' || docType === 'nfce')) {
        const a = auditPayload({ xml });
        // deno-lint-ignore no-explicit-any
        const ab = a.body as any;
        if (a.status === 200 && ab?.tipo === 'nota') {
          valores = (ab.achados || []).filter((f: any) => f.severidade !== 'info').slice(0, 20).map((f: any) => ({
            item: f.item ?? null,
            campo: f.campo,
            mensagem: f.mensagem,
            informado: f.informado ?? null,
            sugerido: f.esperado ?? null,
            como_corrigir: f.como_corrigir || null,
            severidade: f.severidade,
          }));
        } else {
          xmlErro = ab?.error || 'O XML não pôde ser lido.';
        }
      }

      const b = r.body;
      const regra = (b.codigos || []).find((c: any) => c.codigo === codigo)?.regras?.[0] || null;
      // deno-lint-ignore no-explicit-any
      let camposFonte: any[] = b.ia?.campos?.length ? b.ia.campos : (b.campos || []);
      // Na tela de emissão, campo só "possível" atrapalha quando já há campo certo.
      if (camposFonte.some((c) => c.grau === 'afetado')) camposFonte = camposFonte.filter((c) => c.grau === 'afetado');
      return jsonResponse({
        codigo,
        doc_type: b.doc_type,
        mensagem: xMotivo || regra?.mensagem_oficial || null,
        o_que_aconteceu: b.ia?.resposta || (b.resumo || [])[0] || regra?.descricao_regra || null,
        passos: b.ia?.passos?.length ? b.ia.passos : (b.resumo || []).slice(1, 4),
        campos: camposFonte.slice(0, 6).map((c) => ({
          campo: c.campo, tela: c.tela, menu: c.menu, rota: c.rota, grau: c.grau, tags: c.tags, itens: c.itens,
          confirmar: !!c.confirmar,
        })),
        valores,
        xml_erro: xmlErro,
        regra_oficial: regra ? { mensagem: regra.mensagem_oficial, regra: regra.descricao_regra } : null,
        origem: b.ia ? 'ia' : ((b.resumo || []).length ? 'base' : 'sem_base'),
        ia_motivo: b.ia ? undefined : b.ia_motivo,
      });
    }

    // 5f. POST /v1/ask/web — complemento com busca na web. Exige login.
    // Dois motores:
    //   * Claude com web search (ANTHROPIC_API_KEY): cota diária por usuário
    //     e total, porque cada chamada gasta crédito da API.
    //   * Buscador próprio (BUSCADOR_URL, pasta buscador/): sem IA, sem chave
    //     e sem cota. Usado quando não há chave, ou com { "motor": "local" }.
    // Nos dois, a base legal só sai quando as páginas consultadas a trazem.
    if (req.method === 'POST' && path === '/v1/ask/web') {
      const { user } = await getAuthContext(req, supabaseUrl, anonKey);
      if (!user) return jsonResponse({ error: 'Entre na sua conta para usar a busca na web.' }, 401);

      const body = await readJsonObject(req);
      if (!body) return jsonResponse({ error: 'Envie um JSON com o campo "pergunta".' }, 400);
      const pergunta = typeof body.pergunta === 'string' ? body.pergunta.trim() : '';
      if (pergunta.length < 2) return jsonResponse({ error: 'Escreva a pergunta (pelo menos 2 caracteres).' }, 400);
      if (pergunta.length > 2000) return jsonResponse({ error: 'Pergunta longa demais (máximo de 2.000 caracteres).' }, 400);
      const conv = lerConversa(body.conversa);
      conv.linhas = [...lerContextoJson(body.json_resumo), ...conv.linhas];

      const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
      const buscadorUrl = Deno.env.get('BUSCADOR_URL');
      const tavilyKey = Deno.env.get('TAVILY_API_KEY');
      // Sem chave da Anthropic, a Tavily (mesma busca do consultor) atende,
      // com a mesma cota diária por usuário, porque cada busca gasta crédito.
      if (tavilyKey && !apiKey && body.motor !== 'local') {
        const { data: restante, error: quotaError } = await adminClient.rpc('consume_web_answer_quota', {
          p_user_id: user.id,
          p_limit_user: WEB_LIMIT_USER,
          p_limit_total: WEB_LIMIT_TOTAL,
        });
        if (quotaError) return jsonResponse({ error: quotaError.message }, 500);
        if (restante === -1) return jsonResponse({ error: `Você já usou as ${WEB_LIMIT_USER} buscas na web de hoje. A cota volta amanhã.` }, 429);
        if (restante === -2) return jsonResponse({ error: 'A cota diária de buscas na web do sistema acabou. Volta amanhã.' }, 429);
        const { resultados, error } = await buscarNoTavily(tavilyKey, pergunta);
        if (error) {
          await adminClient.rpc('refund_web_answer_quota', { p_user_id: user.id });
          return jsonResponse({ error: `A busca na web falhou: ${error}.` }, 502);
        }
        const trechos = respostaDaTavily(pergunta, resultados);
        // Com o modelo gratuito configurado, a IA lê as páginas junto com a
        // base, responde no formato do CAVOK (resposta, passos, telas e campos)
        // e cita as fontes. Sem modelo, ou se a resposta não passar na
        // conferência, ficam os trechos das páginas.
        const urlCompat = Deno.env.get('IA_API_URL');
        const keyCompat = Deno.env.get('IA_API_KEY');
        const modelos = Deno.env.get('IA_MODELO');
        if (urlCompat && modelos && body.ia !== false) {
          const { role } = await getAuthContext(req, supabaseUrl, anonKey);
          const docType = typeof body.doc_type === 'string' && DOC_TYPES.has(body.doc_type) ? body.doc_type : '';
          const chaveUso = `u:${user.id}`;
          let cotaIa = false;
          const deps = depsDoConsultor(adminClient, ['revisor', 'admin'].includes(role), () => Promise.resolve({ resultados, error: null }));
          const r = await consultar(pergunta, '', docType, deps, async (prompt: string) => {
            if (!cotaIa) {
              const { data: resto, error: e } = await adminClient.rpc('consumir_cota_ia', {
                p_chave: chaveUso, p_limite_chave: IA_LIMIT_USER, p_limite_total: IA_LIMIT_TOTAL,
              });
              if (e) return { resposta: null, modelo: null, motivo: 'indisponivel' };
              if (resto === -1 || resto === -2) return { resposta: null, modelo: null, motivo: 'cota' };
              cotaIa = true;
            }
            return perguntarCompativelComFormato(urlCompat, keyCompat || '', modelos, prompt, FORMATO_CONSULTOR);
          }, { forcarWeb: true, conversa: conv.linhas, consultaWeb: [...conv.perguntas, pergunta].join(' ').slice(-400) });
          if (r.origem === 'ia') {
            const urlsUsadas = new Set(r.fontes.map((f) => f.url).filter(Boolean));
            return jsonResponse({
              pergunta,
              modelo: 'consultor-web',
              modelo_ia: r.modelo,
              texto: r.resposta,
              passos: r.passos,
              campos: r.campos,
              cobertura: r.cobertura,
              ...(r.suporte ? { suporte: r.suporte } : {}),
              fontes: r.fontes.map((f) => ({ tipo: f.tipo, titulo: f.titulo, url: f.url || null })),
              base_legal: (trechos.base_legal || []).filter((b) => !b.fonte_url || urlsUsadas.has(b.fonte_url)),
              trechos: trechos.trechos,
              cota_restante: restante,
            });
          }
          if (cotaIa) await adminClient.rpc('devolver_cota_ia', { p_chave: chaveUso });
          return jsonResponse({ pergunta, ...trechos, ia_motivo: r.ia_motivo || r.origem, cota_restante: restante });
        }
        return jsonResponse({ pergunta, ...trechos, cota_restante: restante });
      }
      if (buscadorUrl && (!apiKey || body.motor === 'local')) {
        try {
          return jsonResponse({ pergunta, ...(await buscarNoBuscador(buscadorUrl, pergunta)) });
        } catch (err) {
          const status = err instanceof BuscadorError ? err.status : 502;
          return jsonResponse({ error: err instanceof Error ? err.message : 'Falha no buscador.' }, status);
        }
      }
      if (!apiKey) {
        return jsonResponse({ error: 'A busca na web ainda não foi configurada no servidor (defina TAVILY_API_KEY, BUSCADOR_URL ou ANTHROPIC_API_KEY).' }, 503);
      }
      const normas = Array.isArray(body.normas)
        ? body.normas.filter((n: unknown): n is string => typeof n === 'string').slice(0, 6).map((n: string) => n.slice(0, 200))
        : [];

      const { data: restante, error: quotaError } = await adminClient.rpc('consume_web_answer_quota', {
        p_user_id: user.id,
        p_limit_user: WEB_LIMIT_USER,
        p_limit_total: WEB_LIMIT_TOTAL,
      });
      if (quotaError) return jsonResponse({ error: quotaError.message }, 500);
      if (restante === -1) {
        return jsonResponse({ error: `Você já usou as ${WEB_LIMIT_USER} buscas na web de hoje. A cota volta amanhã.` }, 429);
      }
      if (restante === -2) {
        return jsonResponse({ error: 'A cota diária de buscas na web do sistema acabou. Volta amanhã.' }, 429);
      }

      const calculo = buildCalcExample(pergunta);
      try {
        const resposta = await askClaudeWithWeb(
          apiKey,
          buildWebUserPrompt(pergunta, { normas, calculo: calculo ? calcSummary(calculo) : undefined }),
        );
        return jsonResponse({ pergunta, ...resposta, cota_restante: restante });
      } catch (err) {
        await adminClient.rpc('refund_web_answer_quota', { p_user_id: user.id });
        const status = err instanceof WebAnswerError ? err.status : 500;
        const message = err instanceof Error ? err.message : 'Falha na busca na web.';
        return jsonResponse({ error: message }, status);
      }
    }

    // 6. POST /v1/rules/ingest (manual ingestion -> legal_source + pending_review rules)
    if (req.method === 'POST' && path === '/v1/rules/ingest') {
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      if (!user || !['revisor', 'admin'].includes(role)) {
        return jsonResponse({ error: 'Acesso restrito a revisor ou admin.' }, 403);
      }

      const body = await readJsonObject(req);
      if (!body) return jsonResponse({ error: 'Corpo da requisição deve ser um objeto JSON.' }, 400);
      const { titulo, url: sourceUrl, tipo_fonte, esfera, uf, texto_extraido } = body;
      if (!titulo || !texto_extraido) {
        return jsonResponse({ error: 'Campos "titulo" e "texto_extraido" são obrigatórios.' }, 400);
      }

      const textoHash = await sha256Hex(texto_extraido);
      const { data: newSource, error: srcErr } = await adminClient
        .from('legal_sources')
        .insert({
          url: sourceUrl || `manual://${user.id}/${Date.now()}`,
          tipo_fonte: tipo_fonte || 'Legislações',
          esfera: esfera || 'Nacional',
          uf: uf || null,
          titulo,
          texto_extraido,
          texto_hash: textoHash,
          coletado_por: `manual:${user.id}`,
          status_validacao: 'nao_revisado',
          vigente: true,
        })
        .select('id')
        .single();

      if (srcErr || !newSource) {
        return jsonResponse({ error: srcErr?.message || 'Erro ao salvar fonte.' }, 500);
      }

      const confidence = computeConfidenceScore({
        isNativeText: true,
        text: texto_extraido,
        url: sourceUrl || '',
      });
      const rules = extractNormativeRules({
        sourceId: newSource.id,
        title: titulo,
        rawText: texto_extraido,
        confidenceScore: confidence,
        forcedEsfera: esfera,
        forcedFonteTipo: tipo_fonte,
      }).map((r) => ({ ...r, created_by: user.id }));

      const { data: insertedRules, error: ruleErr } = await adminClient
        .from('normative_rules')
        .insert(rules)
        .select('id, status, field_label, confidence_score');

      if (ruleErr) return jsonResponse({ error: ruleErr.message }, 500);

      const taxParams = extractTaxTablesFromText({
        sourceId: newSource.id,
        text: texto_extraido,
        esfera: esfera || 'Nacional',
        uf: uf || null,
      }).map((tp) => ({ ...tp, created_by: user.id }));

      if (taxParams.length > 0) {
        await adminClient.from('tax_parameters').insert(taxParams);
      }

      return jsonResponse({ source_id: newSource.id, rules: insertedRules, tax_parameters_count: taxParams.length }, 201);
    }

    // 7. POST /v1/rules/:id/approve | /reject
    const reviewMatch = path.match(/^\/v1\/rules\/([0-9a-fA-F-]+)\/(approve|reject)$/);
    if (req.method === 'POST' && reviewMatch) {
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      if (!user || !['revisor', 'admin'].includes(role)) {
        return jsonResponse({ error: 'Acesso restrito a revisor ou admin.' }, 403);
      }

      const [, ruleId, action] = reviewMatch;
      const newStatus = action === 'approve' ? 'approved' : 'rejected';
      const { data, error } = await adminClient
        .from('normative_rules')
        .update({
          status: newStatus,
          precisa_revisao: false,
          reviewed_by: user.id,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', ruleId)
        .select('id, status, reviewed_at')
        .single();

      if (error) return jsonResponse({ error: error.message }, 400);
      return jsonResponse(data);
    }

    // 8. POST /v1/scrape/run (protected by auth)
    if (req.method === 'POST' && path === '/v1/scrape/run') {
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      if (!user) {
        return jsonResponse({ error: 'Autenticação necessária.' }, 401);
      }
      if (!['revisor', 'admin'].includes(role)) {
        return jsonResponse({ error: 'Acesso restrito a revisor ou admin.' }, 403);
      }
      const resp = await fetch(`${supabaseUrl}/functions/v1/scrape-normatives`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${serviceKey}` },
      });
      const result = await resp.json();
      return jsonResponse(result, resp.status);
    }

    // Backfill de embeddings (job noturno). Só a chave de serviço: grava na
    // base e gasta o Ollama. Processa um lote por chamada; o job repete até
    // "restantes" chegar a zero.
    if (req.method === 'POST' && path === '/v1/admin/embeddings') {
      if (!ehChaveDeServico(req, serviceKey)) return jsonResponse({ error: 'Só a chave de serviço' }, 403);
      const cfg = lerConfigOllama();
      if (!cfg) return jsonResponse({ error: 'OLLAMA_URL não configurado (ou http:// fora de localhost)' }, 503);
      const corpo = await req.json().catch(() => ({}));
      const lote = Math.max(8, Math.min(Number(corpo?.lote) || 64, 128));
      const tabelas = ['source_passages', 'resolucoes_conversa', 'duvidas_fiscais'];
      const resultado: Record<string, { gravados: number; pendentes_no_lote: number; erro?: string }> = {};
      let restantes = 0;
      for (const tabela of tabelas) {
        const { data: pend, error } = await adminClient.rpc('pendentes_embedding', { p_tabela: tabela, p_modelo: cfg.modeloEmbed, p_limit: lote });
        if (error) { resultado[tabela] = { gravados: 0, pendentes_no_lote: 0, erro: error.message }; continue; }
        const itens = (pend || []) as { id: string; texto: string }[];
        let gravados = 0;
        for (let i = 0; i < itens.length; i += 32) {
          const parte = itens.slice(i, i + 32);
          const vs = await gerarEmbeddings(cfg, parte.map((x) => x.texto || ''), 60_000);
          if (!vs) { resultado[tabela] = { gravados, pendentes_no_lote: itens.length, erro: 'Ollama não gerou os embeddings' }; break; }
          const { data: n, error: e2 } = await adminClient.rpc('gravar_embeddings', {
            p_tabela: tabela, p_modelo: cfg.modeloEmbed,
            p_itens: parte.map((x, k) => ({ id: x.id, v: vetorParaTexto(vs[k]) })),
          });
          if (e2) { resultado[tabela] = { gravados, pendentes_no_lote: itens.length, erro: e2.message }; break; }
          gravados += Number(n) || 0;
        }
        resultado[tabela] ??= { gravados, pendentes_no_lote: itens.length };
        if (itens.length === lote) restantes += 1;
      }
      // Falha do Ollama ou do banco: 502, para o job parar em vez de repetir.
      const falhou = Object.values(resultado).some((r) => r.erro);
      return jsonResponse({ modelo: cfg.modeloEmbed, tabelas: resultado, restantes: falhou ? -1 : restantes }, falhou ? 502 : 200);
    }

    // 9. GET /v1/scrape/status
    if (req.method === 'GET' && path === '/v1/scrape/status') {
      const { data: lastLog } = await adminClient
        .from('scrape_logs')
        .select('status, started_at, finished_at, extracted_chars')
        .order('started_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const { count: activeTargets } = await adminClient
        .from('scrape_targets')
        .select('id', { count: 'exact', head: true })
        .eq('ativo', true);

      return jsonResponse({
        status: lastLog?.status || 'idle',
        last_run: lastLog?.finished_at || lastLog?.started_at || null,
        active_targets: activeTargets || 0,
      });
    }

    // Equipe (admin): lista quem tem conta, convida por e-mail e muda o papel.
    // O convite usa o e-mail do Supabase Auth; o link leva de volta ao site.
    if (path === '/v1/admin/equipe' || path === '/v1/admin/equipe/convite' || path === '/v1/admin/equipe/papel') {
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      if (!user || role !== 'admin') return jsonResponse({ error: 'Só admin gerencia a equipe.' }, 403);
      const PAPEIS = ['leitor', 'revisor', 'admin'];

      if (req.method === 'GET' && path === '/v1/admin/equipe') {
        const { data: lista, error } = await adminClient.auth.admin.listUsers({ page: 1, perPage: 500 });
        if (error) return jsonResponse({ error: error.message }, 500);
        const { data: papeis } = await adminClient.from('user_roles').select('user_id, role');
        const porId = new Map((papeis || []).map((r: { user_id: string; role: string }) => [r.user_id, r.role]));
        const pessoas = (lista?.users || []).map((u) => ({
          id: u.id,
          email: u.email,
          papel: porId.get(u.id) || 'leitor',
          confirmado: !!u.email_confirmed_at,
          convidado_em: u.invited_at || null,
          criado_em: u.created_at,
          ultimo_acesso: u.last_sign_in_at || null,
        })).sort((a, b) => String(a.email).localeCompare(String(b.email)));
        return jsonResponse({ pessoas });
      }

      if (req.method === 'POST' && path === '/v1/admin/equipe/convite') {
        const body = await readJsonObject(req);
        const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
        const papel = typeof body?.papel === 'string' ? body.papel : 'leitor';
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) {
          return jsonResponse({ error: 'Informe um e-mail válido.' }, 400);
        }
        if (!PAPEIS.includes(papel)) return jsonResponse({ error: 'Papel inválido (use leitor, revisor ou admin).' }, 400);
        const voltar = typeof body?.redirect_to === 'string' && /^https:\/\/[^\s"'<>]+$/.test(body.redirect_to)
          ? body.redirect_to : undefined;
        let id: string | null = null;
        let jaExistia = false;
        const { data: convite, error } = await adminClient.auth.admin.inviteUserByEmail(email, voltar ? { redirectTo: voltar } : {});
        if (error) {
          if (!/already|registered|exists/i.test(error.message)) {
            const limite = /rate|limit/i.test(error.message);
            return jsonResponse({ error: limite
              ? 'O envio de e-mails do Supabase atingiu o limite por hora. Tente de novo mais tarde ou configure um SMTP próprio no Supabase.'
              : /sending|smtp|mail/i.test(error.message)
                ? 'O e-mail do convite não saiu: o servidor de e-mail do Supabase recusou o envio. Confira o SMTP em Authentication > Emails, ou peça para a pessoa criar a conta pelo botão Entrar e mude o papel dela aqui.'
                : `Não foi possível enviar o convite: ${error.message}` }, limite ? 429 : 502);
          }
          const { data: lista } = await adminClient.auth.admin.listUsers({ page: 1, perPage: 500 });
          id = (lista?.users || []).find((u) => (u.email || '').toLowerCase() === email)?.id || null;
          jaExistia = true;
        } else {
          id = convite?.user?.id || null;
        }
        if (!id) return jsonResponse({ error: 'Conta não encontrada depois do convite.' }, 500);
        const { error: papelErro } = await adminClient.from('user_roles')
          .upsert({ user_id: id, role: papel, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
        if (papelErro) return jsonResponse({ error: papelErro.message }, 500);
        return jsonResponse({ ok: true, id, email, papel, ja_existia: jaExistia });
      }

      if (req.method === 'POST' && path === '/v1/admin/equipe/papel') {
        const body = await readJsonObject(req);
        const id = typeof body?.id === 'string' ? body.id : '';
        const papel = typeof body?.papel === 'string' ? body.papel : '';
        if (!/^[0-9a-f-]{36}$/i.test(id)) return jsonResponse({ error: 'Informe o id da pessoa.' }, 400);
        if (!PAPEIS.includes(papel)) return jsonResponse({ error: 'Papel inválido (use leitor, revisor ou admin).' }, 400);
        if (id === user.id && papel !== 'admin') {
          return jsonResponse({ error: 'Você não pode tirar o seu próprio papel de admin.' }, 400);
        }
        const { error } = await adminClient.from('user_roles')
          .upsert({ user_id: id, role: papel, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
        if (error) return jsonResponse({ error: error.message }, 500);
        return jsonResponse({ ok: true, id, papel });
      }
      return jsonResponse({ error: 'Método não permitido.' }, 405);
    }

    // 10. GET /v1/admin/metrics
    if (req.method === 'GET' && path === '/v1/admin/metrics') {
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      if (!user || !['revisor', 'admin'].includes(role)) {
        return jsonResponse({ error: 'Acesso restrito a revisor ou admin.' }, 403);
      }

      const daysAgo7 = new Date(Date.now() - 7 * 86400_000).toISOString();
      const daysAgo90 = new Date(Date.now() - 90 * 86400_000).toISOString();

      const [{ count: pendingOld }, { count: staleSources }, { data: deadLetters }] =
        await Promise.all([
          adminClient
            .from('normative_rules')
            .select('id', { count: 'exact', head: true })
            .eq('status', 'pending_review')
            .lt('created_at', daysAgo7),
          adminClient
            .from('legal_sources')
            .select('id', { count: 'exact', head: true })
            .eq('vigente', true)
            .lt('data_coletada', daysAgo90),
          adminClient
            .from('scrape_dead_letter')
            .select('id, url, reason, failure_count, created_at')
            .eq('resolved', false),
        ]);

      return jsonResponse({
        pending_review_over_7_days: pendingOld || 0,
        stale_sources_over_90_days: staleSources || 0,
        dead_letter_items: deadLetters || [],
      });
    }

    // 11. GET /v1/admin/coverage-gaps
    if (req.method === 'GET' && path === '/v1/admin/coverage-gaps') {
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      if (!user || !['revisor', 'admin'].includes(role)) {
        return jsonResponse({ error: 'Acesso restrito a revisor ou admin.' }, 403);
      }
      const { data: gaps, error } = await adminClient
        .from('coverage_gaps')
        .select('codigo_rejeicao, doc_type, uf, campo_suspeito')
        .limit(500);
      if (error) return jsonResponse({ error: error.message }, 500);

      const counts = new Map<string, { codigo_rejeicao: string | null; doc_type: string; uf: string | null; count: number }>();
      for (const g of gaps || []) {
        const key = `${g.doc_type}|${g.codigo_rejeicao || 'UNKNOWN'}|${g.uf || ''}`;
        const prev = counts.get(key);
        if (prev) prev.count += 1;
        else counts.set(key, { codigo_rejeicao: g.codigo_rejeicao, doc_type: g.doc_type, uf: g.uf, count: 1 });
      }
      const sorted = [...counts.values()].sort((a, b) => b.count - a.count);
      return jsonResponse({ gaps: sorted });
    }

    // 12. POST /v1/validate/:id/client-summary
    const summaryMatch = path.match(/^\/v1\/validate\/([0-9a-fA-F-]+)\/client-summary$/);
    if (req.method === 'POST' && summaryMatch) {
      const feedbackId = summaryMatch[1];

      // Mirrors validation_feedback_read RLS: readable by revisor/admin, or by
      // the user who created it. This route uses adminClient (service role),
      // so the check must be done here explicitly — otherwise anyone who
      // learns/guesses a validation_id can read another client's diagnosis.
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      if (!user) {
        return jsonResponse({ error: 'Autenticação necessária.' }, 401);
      }

      const { data: fb, error } = await adminClient
        .from('validation_feedback')
        .select('*')
        .eq('id', feedbackId)
        .single();
      if (error || !fb) return jsonResponse({ error: 'Diagnóstico não encontrado.' }, 404);

      const isReviewer = ['revisor', 'admin'].includes(role);
      if (!isReviewer && (!fb.created_by || fb.created_by !== user.id)) {
        return jsonResponse({ error: 'Acesso restrito ao autor do diagnóstico ou a revisor/admin.' }, 403);
      }

      const resumoCliente =
        `Identificamos que o documento (${fb.doc_type.toUpperCase()}) foi rejeitado${fb.codigo_rejeicao ? ` pelo código ${fb.codigo_rejeicao}` : ''}. ` +
        `Para corrigir, revise o campo "${fb.campo_json_focus || 'informado'}"${fb.valor_atual ? ` (atualmente preenchido com "${fb.valor_atual}")` : ''} ` +
        `no cadastro/emissão e tente reenviar a nota.`;

      return jsonResponse({
        validation_id: fb.id,
        resumo_cliente: resumoCliente,
        diagnostico_tecnico_original: fb.diagnostico,
      });
    }

    // 13. GET /v1/admin/parser-samples (raw errors with failed/low-confidence parsing)
    if (req.method === 'GET' && path === '/v1/admin/parser-samples') {
      const { user, role } = await getAuthContext(req, supabaseUrl, anonKey);
      if (!user || !['revisor', 'admin'].includes(role)) {
        return jsonResponse({ error: 'Acesso restrito a revisor ou admin.' }, 403);
      }
      const { data, error } = await adminClient
        .from('validation_feedback')
        .select('id, doc_type, erro_bruto_original, codigo_rejeicao, parser_confidence, created_at')
        .not('erro_bruto_original', 'is', null)
        .or('codigo_rejeicao.is.null,parser_confidence.lt.0.6')
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ samples: data || [] });
    }

    return jsonResponse({ error: `Rota não encontrada: ${path}` }, 404);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Internal server error' },
      500,
    );
  }
});
