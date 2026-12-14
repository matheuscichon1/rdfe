/*
 * Correção de documentos fiscais (KMM Sys Revisor automático).
 *
 * Funções puras, sem dependência do navegador, usadas pela página
 * (window.CorrecaoCore) e pelos testes em Node (module.exports). Usam o
 * núcleo fiscal (FiscalCore) para auditar.
 *
 *   - corrigirXml: aplica no XML as correções de cálculo cujo valor certo é
 *     conhecido (valor do item, impostos do item e totais) e repete a auditoria
 *     até não sobrar nada a corrigir; o que mudou em cascata vira "efeito".
 *   - simular: diz se a nota passaria nas conferências ou qual seria a próxima
 *     rejeição provável.
 *   - roteiro: o que fazer agora (corrigir e reenviar, cancelar, CC-e,
 *     complementar, devolução, inutilizar) conforme a situação e os prazos.
 *   - textoCce, complementar, devolucao: dados prontos para o próximo passo.
 *   - origemCadastro, agruparLote, recorrencia: corrigir na origem.
 *
 * Nada aqui assina nem transmite: o XML corrigido precisa ser gerado de novo
 * no emissor (CAVOK), que assina e envia.
 */
(function (root, factory) {
  const fc = root && root.FiscalCore ? root.FiscalCore
    : (typeof require === 'function' ? require('./fiscal-core.js') : null);
  const api = factory(fc);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CorrecaoCore = api;
})(typeof window !== 'undefined' ? window : globalThis, function (FiscalCore) {
  'use strict';

  const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
  const fmt = (v) => Number(v).toFixed(2);
  const HORA = 3600 * 1000;

  // Campo do achado -> onde fica no XML. "grupo" é o elemento que contém a tag
  // dentro do <det> (itens) ou do <ICMSTot> (totais).
  const CAMPOS_ITEM = {
    'Valor do produto': { grupo: 'prod', tag: 'vProd' },
    'ICMS do item': { grupo: 'ICMS', tag: 'vICMS' },
    'ICMS-ST do item': { grupo: 'ICMS', tag: 'vICMSST' },
    'IPI do item': { grupo: 'IPI', tag: 'vIPI' },
    'PIS do item': { grupo: 'PIS', tag: 'vPIS' },
    'COFINS do item': { grupo: 'COFINS', tag: 'vCOFINS' },
    'CBS do item': { grupo: 'IBSCBS', tag: 'vCBS' },
    'IBS estadual do item': { grupo: 'IBSCBS', tag: 'vIBSUF' },
    'IBS municipal do item': { grupo: 'IBSCBS', tag: 'vIBSMun' }
  };
  const CAMPOS_TOTAL = {
    'Total dos produtos': 'vProd', 'Total da base do ICMS': 'vBC', 'Total do ICMS': 'vICMS',
    'Total da base do ICMS-ST': 'vBCST', 'Total do ICMS-ST': 'vST', 'Total do frete': 'vFrete',
    'Total do seguro': 'vSeg', 'Total do desconto': 'vDesc', 'Total do IPI': 'vIPI', 'Total do II': 'vII',
    'Total do PIS': 'vPIS', 'Total da COFINS': 'vCOFINS', 'Valor total da nota': 'vNF'
  };

  // Totais da reforma: caminho dentro de IBSCBSTot.
  const CAMPOS_TOTAL_IBS = {
    'Total da base do IBS/CBS': [[], 'vBCIBSCBS'],
    'Total do IBS estadual': [['gIBS', 'gIBSUF'], 'vIBSUF'],
    'Total do IBS municipal': [['gIBS', 'gIBSMun'], 'vIBSMun'],
    'Total do IBS': [['gIBS'], 'vIBS'],
    'Total da CBS': [['gCBS'], 'vCBS']
  };

  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Bloco <grupo ...>...</grupo> (com ou sem prefixo de namespace) a partir de "desde".
  function bloco(xml, nome, desde = 0, ate = xml.length) {
    const re = new RegExp(`<(?:[\\w.-]+:)?${esc(nome)}(?:\\s[^>]*)?>`, 'g');
    re.lastIndex = desde;
    const a = re.exec(xml);
    if (!a || a.index >= ate) return null;
    const fim = new RegExp(`</(?:[\\w.-]+:)?${esc(nome)}\\s*>`, 'g');
    fim.lastIndex = a.index + a[0].length;
    const b = fim.exec(xml);
    if (!b || b.index > ate) return null;
    return { ini: a.index, corpoIni: a.index + a[0].length, corpoFim: b.index, fim: b.index + b[0].length };
  }
  function blocoItem(xml, n) {
    const re = /<(?:[\w.-]+:)?det\s[^>]*nItem\s*=\s*["'](\d+)["'][^>]*>/g;
    let m;
    while ((m = re.exec(xml))) {
      if (Number(m[1]) === Number(n)) {
        const fim = /<\/(?:[\w.-]+:)?det\s*>/g;
        fim.lastIndex = m.index;
        const b = fim.exec(xml);
        return b ? { ini: m.index, fim: b.index + b[0].length } : null;
      }
    }
    return null;
  }
  // Troca o texto de <tag> dentro de [ini, fim). Devolve o XML novo e o valor antigo.
  function trocarTag(xml, tag, valor, ini, fim) {
    const re = new RegExp(`(<(?:[\\w.-]+:)?${esc(tag)}>)([^<]*)(</(?:[\\w.-]+:)?${esc(tag)}>)`, 'g');
    re.lastIndex = ini;
    const m = re.exec(xml);
    if (!m || m.index + m[0].length > fim) return null;
    return { xml: xml.slice(0, m.index) + m[1] + valor + m[3] + xml.slice(m.index + m[0].length), antes: m[2] };
  }

  function localDoAchado(xml, f) {
    if (f.item && CAMPOS_ITEM[f.campo]) {
      const det = blocoItem(xml, f.item);
      if (!det) return null;
      const g = bloco(xml, CAMPOS_ITEM[f.campo].grupo, det.ini, det.fim);
      return g ? { tag: CAMPOS_ITEM[f.campo].tag, ini: g.corpoIni, fim: g.corpoFim } : null;
    }
    if (!f.item && CAMPOS_TOTAL_IBS[f.campo]) {
      let g = bloco(xml, 'IBSCBSTot');
      for (const sub of CAMPOS_TOTAL_IBS[f.campo][0]) g = g && bloco(xml, sub, g.corpoIni, g.corpoFim);
      if (!g) return null;
      // vIBS fica direto em gIBS, depois de gIBSUF e gIBSMun: procura a partir do fim deles.
      let ini = g.corpoIni;
      if (CAMPOS_TOTAL_IBS[f.campo][1] === 'vIBS') {
        const sub = bloco(xml, 'gIBSMun', g.corpoIni, g.corpoFim) || bloco(xml, 'gIBSUF', g.corpoIni, g.corpoFim);
        if (sub) ini = sub.fim;
      }
      return { tag: CAMPOS_TOTAL_IBS[f.campo][1], ini, fim: g.corpoFim };
    }
    if (!f.item && CAMPOS_TOTAL[f.campo]) {
      const g = bloco(xml, 'ICMSTot');
      return g ? { tag: CAMPOS_TOTAL[f.campo], ini: g.corpoIni, fim: g.corpoFim } : null;
    }
    return null;
  }

  /** Achados que a correção automática sabe resolver (valor certo conhecido). */
  function corrigivel(f) {
    return typeof f.esperado === 'number' && Number.isFinite(f.esperado) &&
      (CAMPOS_ITEM[f.campo] && f.item ? true : (!f.item && !!(CAMPOS_TOTAL[f.campo] || CAMPOS_TOTAL_IBS[f.campo])));
  }

  /**
   * Corrige no XML o que tem valor certo conhecido e repete até estabilizar.
   * Passo 1 = correções diretas; passos seguintes = efeitos em cascata (por
   * exemplo, o total do ICMS depois de corrigir o ICMS de um item).
   */
  function corrigirXml(xmlText, { maxPassos = 6 } = {}) {
    let xml = String(xmlText || '');
    const chave = (f) => `${f.item || 0}|${f.campo}`;
    const antes = FiscalCore.audit(FiscalCore.modelFromXml(xml));
    const apontados = new Set(antes.map(chave));
    const mudancas = [];
    // Ordem: itens, depois totais, por último o valor da nota, que depende dos demais.
    const etapa = (fs) => {
      const itens = fs.filter((f) => f.item);
      if (itens.length) return itens;
      const totais = fs.filter((f) => CAMPOS_TOTAL[f.campo] !== 'vNF');
      return totais.length ? totais : fs;
    };
    for (let passo = 1; passo <= maxPassos; passo++) {
      const achados = etapa(FiscalCore.audit(FiscalCore.modelFromXml(xml)).filter(corrigivel));
      if (!achados.length) break;
      let mudou = false;
      achados.forEach((f) => {
        const loc = localDoAchado(xml, f);
        if (!loc) return;
        const r = trocarTag(xml, loc.tag, fmt(f.esperado), loc.ini, loc.fim);
        if (!r || Number(r.antes) === Number(fmt(f.esperado))) return;
        xml = r.xml;
        mudou = true;
        mudancas.push({ passo, item: f.item || null, campo: f.campo, tag: loc.tag, de: r.antes, para: fmt(f.esperado), codigo: f.codigo || null, conta: f.mensagem || null, efeito: !apontados.has(chave(f)) });
      });
      if (!mudou) break;
    }
    const depois = FiscalCore.audit(FiscalCore.modelFromXml(xml));
    return {
      xml,
      mudancas,
      efeitos: mudancas.filter((m) => m.efeito),
      // Achados que só surgiram por causa da correção (ex.: a base do ICMS que
      // ficou diferente do novo valor do produto): pedem conferência humana.
      novosParaConferir: depois.filter((f) => !apontados.has(chave(f))),
      resolvidos: antes.filter((f) => !depois.some((d) => chave(d) === chave(f))).length,
      restantes: depois,
      assinaturaInvalida: mudancas.length > 0 && /<(?:[\w.-]+:)?Signature[\s>]/.test(xml)
    };
  }

  /** Roda todas as conferências e diz se a nota passaria ou qual a próxima rejeição provável. */
  function simular(entrada) {
    const model = typeof entrada === 'string' ? FiscalCore.modelFromXml(entrada) : entrada;
    const achados = FiscalCore.audit(model);
    const pend = achados.filter((f) => f.severidade === 'corrigir');
    const conferir = achados.filter((f) => f.severidade !== 'corrigir');
    return {
      passaria: pend.length === 0,
      proxima: pend[0] || null,
      pendencias: pend,
      conferir,
      regrasConferidas: FiscalCore.auditDetalhado(model).conferidas.length
    };
  }

  // ---------------------------------------------------------------------------
  // Roteiro: o que fazer agora
  // ---------------------------------------------------------------------------
  /**
   * situacao: 'nao_enviada' | 'rejeitada' | 'denegada' | 'autorizada' | 'numero_pulado'
   * horas: horas desde a autorização (só para 'autorizada')
   * tipoErro: 'valor' (base, alíquota, quantidade, valor do imposto) | 'cadastral'
   *   (dado que não troca as partes nem valores) | 'partes' (remetente/destinatário)
   *   | 'data' (data de emissão ou saída)
   * modelo: '55' (NF-e) ou '65' (NFC-e)
   * imposto: 'a_menor' | 'a_maior' (só para tipoErro 'valor' fora do prazo)
   */
  function roteiro({ situacao, horas = null, tipoErro = 'valor', modelo = '55', imposto = 'a_menor' } = {}) {
    const passos = [];
    const alertas = [];
    let titulo;
    const nfce = str(modelo) === '65';
    if (situacao === 'nao_enviada' || situacao === 'rejeitada') {
      titulo = 'Corrigir e transmitir de novo';
      passos.push('Corrija o campo apontado no CAVOK (no cadastro, se o erro vier dele).');
      passos.push('Valide de novo aqui antes de transmitir: a simulação mostra se aparece outra rejeição.');
      passos.push(situacao === 'rejeitada'
        ? 'Transmita com o mesmo número: nota rejeitada não usa a numeração.'
        : 'Transmita normalmente.');
      if (situacao === 'rejeitada') alertas.push('Se a rejeição foi de duplicidade (204 ou 539), não reenvie: consulte a nota que já existe com aquela chave.');
    } else if (situacao === 'denegada') {
      titulo = 'Nota denegada: não há correção';
      passos.push('A nota denegada fica registrada e o número não pode ser reaproveitado nem cancelado.');
      passos.push('Regularize a situação cadastral (do emitente ou do destinatário) na SEFAZ.');
      passos.push('Depois, emita uma nova nota com outro número.');
    } else if (situacao === 'numero_pulado') {
      titulo = 'Inutilizar a numeração';
      passos.push('Peça a inutilização da faixa de números que não foi usada, pelo CAVOK.');
      passos.push('Inutilize só números que nunca foram autorizados nem denegados.');
    } else if (situacao === 'autorizada') {
      const h = Number(horas);
      const temHoras = horas !== null && horas !== '' && Number.isFinite(h);
      const dentroCanc = temHoras && h < 24;
      const dentroCce = temHoras && h < 720;
      if (nfce) alertas.push('NFC-e: o prazo de cancelamento é definido por cada UF e costuma ser menor que o da NF-e. Confira o da sua UF antes de seguir.');
      if (!temHoras) alertas.push('Informe há quantas horas a nota foi autorizada para conferir os prazos.');
      if (tipoErro === 'cadastral' && dentroCce) {
        titulo = 'Corrigir com Carta de Correção';
        passos.push('Emita a CC-e pelo CAVOK com o texto do que mudou (o texto pronto está abaixo de cada pendência).');
        passos.push('A CC-e mais recente substitui as anteriores: repita no texto as correções que já tinham sido feitas.');
      } else if (dentroCanc) {
        titulo = 'Cancelar e emitir de novo';
        passos.push(`Cancele a nota agora (prazo de 24 horas a partir da autorização; faltam cerca de ${Math.max(0, Math.floor(24 - h))} h).`);
        passos.push('Corrija o erro no CAVOK e emita uma nova nota, com outro número.');
        if (tipoErro === 'cadastral') alertas.push('Este erro também caberia numa CC-e, sem cancelar.');
      } else {
        if (tipoErro === 'cadastral' && temHoras && !dentroCce) alertas.push('O prazo da CC-e (720 horas) terminou.');
        if (tipoErro === 'valor' && imposto === 'a_menor') {
          titulo = 'Emitir nota complementar';
          passos.push('Emita uma NF-e complementar (finalidade 2) referenciando a chave da nota original.');
          passos.push('Informe só a diferença dos valores ou impostos que faltaram.');
        } else if (tipoErro === 'valor') {
          titulo = 'Devolução, estorno ou pedido à SEFAZ';
          passos.push('Imposto destacado a maior não se corrige com complementar.');
          passos.push('Se a mercadoria voltar, use nota de devolução. Se não, avalie o estorno do débito na escrituração ou o pedido de cancelamento extemporâneo à SEFAZ da sua UF.');
        } else {
          titulo = 'Cancelamento extemporâneo ou nova operação';
          passos.push('Passado o prazo de cancelamento, troca de remetente, destinatário ou data não tem correção direta.');
          passos.push('Peça o cancelamento extemporâneo à SEFAZ da sua UF, se ela prever, ou trate como devolução e nova emissão.');
        }
        alertas.push('Confirme com a contabilidade antes: a saída escolhida afeta a escrituração.');
      }
    } else {
      titulo = 'Escolha a situação da nota';
    }
    return { titulo, passos, alertas };
  }

  // ---------------------------------------------------------------------------
  // Carta de Correção, complementar, devolução
  // ---------------------------------------------------------------------------
  /** Monta o texto da CC-e (xCorrecao: 15 a 1000 caracteres) a partir das correções. */
  function textoCce(correcoes, { anteriores = [] } = {}) {
    const linhas = [...anteriores, ...correcoes]
      .map((c) => (typeof c === 'string' ? c : `Onde se lê ${c.campo}${c.item ? ` do item ${c.item}` : ''}: "${str(c.de)}", leia-se: "${str(c.para)}".`))
      .map((t) => t.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const texto = linhas.join(' ');
    const avisos = [];
    if (texto.length < 15) avisos.push('O texto precisa de pelo menos 15 caracteres.');
    if (texto.length > 1000) avisos.push('O texto passou de 1.000 caracteres: divida em menos itens por carta ou resuma.');
    if (/[<>&]/.test(texto)) avisos.push('Tire os caracteres < > & do texto.');
    return { texto: texto.slice(0, 1000), tamanho: texto.length, avisos, valido: avisos.length === 0 };
  }

  const TOTAIS_COMPLEMENTO = {
    'Total do ICMS': 'vICMS', 'Total do ICMS-ST': 'vST', 'Total do IPI': 'vIPI',
    'Total do PIS': 'vPIS', 'Total da COFINS': 'vCOFINS', 'Valor total da nota': 'vNF'
  };
  /**
   * Nota complementar: diferença dos impostos destacados a menor. Compara o
   * que cada item deveria ter (achado com "esperado") com o que foi informado.
   */
  function complementar(entrada) {
    const model = typeof entrada === 'string' ? FiscalCore.modelFromXml(entrada) : entrada;
    const achados = FiscalCore.audit(model).filter((f) => typeof f.esperado === 'number' && typeof f.informado === 'number');
    const itens = achados
      .filter((f) => f.item && CAMPOS_ITEM[f.campo] && f.campo !== 'Valor do produto' && f.esperado - f.informado > 0.005)
      .map((f) => ({ item: f.item, campo: f.campo, tag: CAMPOS_ITEM[f.campo].tag, diferenca: Number(fmt(f.esperado - f.informado)) }));
    const aMaior = achados.filter((f) => f.item && CAMPOS_ITEM[f.campo] && f.informado - f.esperado > 0.005);
    const porTag = {};
    itens.forEach((i) => { porTag[i.tag] = Number(fmt((porTag[i.tag] || 0) + i.diferenca)); });
    return {
      aplicavel: itens.length > 0,
      campos: {
        finNFe: '2',
        refNFe: model.chave || null,
        natOp: 'Complemento de imposto'
      },
      itens,
      totais: porTag,
      aMaior: aMaior.map((f) => ({ item: f.item, campo: f.campo, diferenca: Number(fmt(f.informado - f.esperado)) })),
      avisos: [
        'Na complementar de imposto, informe só o valor do imposto que faltou; quantidade e valor dos produtos ficam zerados.',
        ...(aMaior.length ? ['Há imposto destacado a maior em algum item: isso não se resolve com complementar.'] : [])
      ]
    };
  }

  // CFOP da venda -> CFOP da nota de entrada por devolução (emitida pelo
  // vendedor quando o comprador não emite a nota de devolução).
  const CFOP_DEVOLUCAO = {
    5101: '1201', 5102: '1202', 6101: '2201', 6102: '2202',
    5401: '1410', 5403: '1411', 5405: '1411', 6401: '2410', 6403: '2411', 6404: '2411',
    5124: '1203', 5125: '1204', 6124: '2203', 6125: '2204',
    6107: '2201', 6108: '2202'
  };
  function devolucao(entrada) {
    const model = typeof entrada === 'string' ? FiscalCore.modelFromXml(entrada) : entrada;
    const itens = model.itens.map((it) => {
      const c = str(it.cfop).replace(/\D/g, '');
      return { item: it.n, cfopOriginal: c, cfopDevolucao: CFOP_DEVOLUCAO[c] || null };
    });
    return {
      campos: { finNFe: '4', tpNF: '0', refNFe: model.chave || null, natOp: 'Devolução de venda' },
      itens,
      semCorrespondencia: itens.filter((i) => !i.cfopDevolucao).map((i) => i.item),
      avisos: [
        'Repita os itens devolvidos com a mesma quantidade (ou a parte devolvida) e os mesmos impostos, proporcionalmente.',
        'Se o comprador for contribuinte do ICMS, normalmente é ele quem emite a nota de devolução; esta entrada vale quando ele não emite.',
        'Confira os CFOP sugeridos com a contabilidade.'
      ]
    };
  }

  // ---------------------------------------------------------------------------
  // Corrigir na origem
  // ---------------------------------------------------------------------------
  function produtoDoItem(xml, n) {
    if (!xml) return null;
    const det = blocoItem(xml, n);
    if (!det) return null;
    const pega = (t) => {
      const m = new RegExp(`<(?:[\\w.-]+:)?${t}>([^<]*)<`).exec(xml.slice(det.ini, det.fim));
      return m ? m[1].trim() : null;
    };
    return { codigo: pega('cProd'), descricao: pega('xProd') };
  }
  /** Diz em qual cadastro do CAVOK está a causa do achado, quando dá para saber. */
  function origemCadastro(f, { xml = null } = {}) {
    const campo = str(f && f.campo);
    const cod = str(f && f.codigo);
    if (/NCM|CEST|cClassTrib|Unidade|GTIN|EAN|Origem/i.test(campo) || ['778', '806', '524', '1023', '1024', '1025'].includes(cod)) {
      const p = f.item ? produtoDoItem(xml, f.item) : null;
      return { cadastro: 'produto', registro: p, motivo: 'O dado vem do cadastro do produto: corrija lá para as próximas notas saírem certas.' };
    }
    if (/destinat|cliente/i.test(campo) || ['208', '210', '237', '220', '696'].includes(cod)) {
      return { cadastro: 'cliente', registro: null, motivo: 'O dado vem do cadastro do cliente: corrija lá para as próximas notas.' };
    }
    if (/emitente/i.test(campo) || ['207', '209'].includes(cod)) {
      return { cadastro: 'sede', registro: null, motivo: 'O dado vem do cadastro da Sede (emitente).' };
    }
    if (/Alíquota|CST|CSOSN|Base/i.test(campo)) {
      return { cadastro: 'parametrizacao', registro: f.item ? produtoDoItem(xml, f.item) : null, motivo: 'Alíquota, CST e base vêm da parametrização fiscal (Tabela 2): ajuste a regra para o produto e a operação.' };
    }
    return null;
  }

  /** Agrupa as pendências de um lote: mesma rejeição e campo em várias notas. */
  function agruparLote(linhas) {
    const grupos = new Map();
    (linhas || []).forEach((l) => {
      const achados = (l.result && l.result.auditoria && l.result.auditoria.achados) || [];
      const vistos = new Set();
      achados.filter((f) => f.severidade === 'corrigir').forEach((f) => {
        const chave = `${f.codigo || ''}|${f.campo}`;
        if (vistos.has(chave)) return;
        vistos.add(chave);
        if (!grupos.has(chave)) grupos.set(chave, { codigo: f.codigo || null, campo: f.campo, como_corrigir: f.como_corrigir || '', origem: origemCadastro(f), notas: [] });
        grupos.get(chave).notas.push(l.numero || l.arquivo);
      });
    });
    return [...grupos.values()].filter((g) => g.notas.length > 1).sort((a, b) => b.notas.length - a.notas.length);
  }

  /** Quantas vezes o mesmo código apareceu no histórico nos últimos "dias". */
  function recorrencia(historico, codigo, { dias = 7, agora = Date.now() } = {}) {
    const desde = agora - dias * 24 * HORA;
    return (historico || []).filter((h) => {
      const t = Date.parse(h.created_at || h.criado_em || h.data || 0);
      const cods = (h.resumo && (h.resumo.codigos_todos || h.resumo.codigos)) || [];
      return t >= desde && cods.map(String).includes(String(codigo));
    }).length;
  }

  // ---------------------------------------------------------------------------
  // CT-e e MDF-e: conferências aritméticas e roteiro de eventos
  // ---------------------------------------------------------------------------
  const n2 = (v) => (v === undefined || v === null || v === '' ? undefined : Number(v));
  function textoDe(xml, tag, ini = 0, fim = xml.length) {
    const re = new RegExp(`<(?:[\\w.-]+:)?${esc(tag)}>([^<]*)</`, 'g');
    re.lastIndex = ini;
    const m = re.exec(xml);
    return m && m.index < fim ? m[1].trim() : undefined;
  }
  function tipoOutroXml(xml) {
    const t = String(xml || '');
    if (/<(?:[\w.-]+:)?(?:cteProc|CTe|infCte)\b/.test(t)) return 'cte';
    if (/<(?:[\w.-]+:)?(?:mdfeProc|MDFe|infMDFe)\b/.test(t)) return 'mdfe';
    return null;
  }
  /** Conferências de CT-e e MDF-e. Achados no mesmo formato do FiscalCore. */
  function auditarOutro(xml) {
    xml = String(xml || '');
    const tipo = tipoOutroXml(xml);
    const out = [];
    const dif = (a, b) => Math.abs(a - b) > 0.01;
    const add = (f) => out.push({ severidade: 'conferir', tela: tipo, ...f });
    if (tipo === 'cte') {
      const vp = bloco(xml, 'vPrest');
      if (vp) {
        const vT = n2(textoDe(xml, 'vTPrest', vp.corpoIni, vp.corpoFim));
        const vRec = n2(textoDe(xml, 'vRec', vp.corpoIni, vp.corpoFim));
        let somaComp = 0; let temComp = false; let pos = vp.corpoIni; let c;
        while ((c = bloco(xml, 'Comp', pos, vp.corpoFim))) { somaComp += Number(textoDe(xml, 'vComp', c.corpoIni, c.corpoFim) || 0); temComp = true; pos = c.fim; }
        somaComp = Math.round(somaComp * 100) / 100;
        if (temComp && vT !== undefined && dif(somaComp, vT)) add({ campo: 'Valor total da prestação', mensagem: `Valor total da prestação ${vT.toFixed(2)}, mas a soma dos componentes dá ${somaComp.toFixed(2)}.`, esperado: somaComp, informado: vT, fonte: 'MOC do CT-e, grupo vPrest', como_corrigir: 'O total da prestação costuma ser a soma dos componentes do frete: confira os componentes ou o total.' });
        if (vT !== undefined && vRec !== undefined && vRec > vT + 0.01) add({ campo: 'Valor a receber', mensagem: `Valor a receber ${vRec.toFixed(2)} maior que o total da prestação ${vT.toFixed(2)}.`, esperado: vT, informado: vRec, fonte: 'MOC do CT-e, grupo vPrest', como_corrigir: 'O valor a receber não passa do total da prestação.' });
      }
      const icms = bloco(xml, 'imp') && bloco(xml, 'ICMS', bloco(xml, 'imp').corpoIni, bloco(xml, 'imp').corpoFim);
      if (icms) {
        const vBC = n2(textoDe(xml, 'vBC', icms.corpoIni, icms.corpoFim));
        const p = n2(textoDe(xml, 'pICMS', icms.corpoIni, icms.corpoFim));
        const v = n2(textoDe(xml, 'vICMS', icms.corpoIni, icms.corpoFim));
        if (vBC !== undefined && p !== undefined && v !== undefined) {
          const esperado = Math.round(vBC * p) / 100;
          if (dif(esperado, v)) add({ campo: 'ICMS do frete', mensagem: `ICMS de ${v.toFixed(2)}, mas base ${vBC.toFixed(2)} × ${p}% = ${esperado.toFixed(2)}.`, esperado, informado: v, fonte: 'Auditoria de cálculo (LC 87/1996, art. 13)', como_corrigir: 'Confira a alíquota e a base do ICMS do frete.' });
        }
      }
    } else if (tipo === 'mdfe') {
      const tot = bloco(xml, 'tot');
      const conta = (tag) => (xml.match(new RegExp(`<(?:[\\w.-]+:)?${tag}[\\s>]`, 'g')) || []).length;
      if (tot) {
        [['qNFe', 'infNFe', 'Quantidade de NF-e'], ['qCTe', 'infCTe', 'Quantidade de CT-e'], ['qMDFe', 'infMDFeTransp', 'Quantidade de MDF-e']].forEach(([q, tag, nome]) => {
          const inf = n2(textoDe(xml, q, tot.corpoIni, tot.corpoFim));
          const real = conta(tag);
          if (inf !== undefined && inf !== real) add({ campo: nome, mensagem: `${nome} informada no total: ${inf}; o manifesto lista ${real}.`, esperado: real, informado: inf, fonte: 'MOC do MDF-e, grupo tot', como_corrigir: 'O total precisa bater com os documentos vinculados no manifesto.' });
        });
        const vCarga = n2(textoDe(xml, 'vCarga', tot.corpoIni, tot.corpoFim));
        const qCarga = n2(textoDe(xml, 'qCarga', tot.corpoIni, tot.corpoFim));
        if (vCarga !== undefined && vCarga <= 0) add({ campo: 'Valor da carga', mensagem: 'Valor total da carga zerado.', esperado: null, informado: vCarga, fonte: 'MOC do MDF-e, grupo tot', como_corrigir: 'Informe o valor total da carga transportada.' });
        if (qCarga !== undefined && qCarga <= 0) add({ campo: 'Peso da carga', mensagem: 'Peso bruto total da carga zerado.', esperado: null, informado: qCarga, fonte: 'MOC do MDF-e, grupo tot', como_corrigir: 'Informe o peso bruto total da carga.' });
      }
    }
    return { tipo, achados: out };
  }

  /** O que fazer com um MDF-e já autorizado. */
  function roteiroMdfe(acao) {
    const R = {
      encerrar: ['Encerrar o MDF-e', ['Registre o evento de encerramento (110112) pelo CAVOK ao fim do percurso.', 'Informe a UF e o município de encerramento e a data.', 'Enquanto houver MDF-e aberto para o mesmo veículo e UF de carregamento, um novo pode ser rejeitado.']],
      condutor: ['Incluir condutor', ['Registre o evento de inclusão de condutor (110114) com nome e CPF do motorista.', 'Não há evento para retirar condutor: inclua o novo e mantenha o histórico.']],
      dfe: ['Incluir documento (NF-e/CT-e)', ['Registre o evento de inclusão de DF-e (110115) com a chave do documento e o município de descarregamento.', 'O documento precisa estar autorizado antes da inclusão.']],
      cancelar: ['Cancelar o MDF-e', ['O cancelamento (110111) só é aceito antes do início da viagem e dentro do prazo da SEFAZ autorizadora.', 'Depois de iniciada a viagem, encerre em vez de cancelar.']]
    };
    const r = R[acao];
    return r ? { titulo: r[0], passos: r[1], alertas: ['Confira os prazos e códigos de evento na NT vigente do MDF-e.'] } : { titulo: 'Escolha o que fazer', passos: [], alertas: [] };
  }

  return { auditarOutro, tipoOutroXml, roteiroMdfe, corrigirXml, simular, roteiro, textoCce, complementar, devolucao, origemCadastro, agruparLote, recorrencia, corrigivel, CFOP_DEVOLUCAO };
});
