import { comNomesAmigaveis, type CampoAfetado, type Material } from './resumo_base.ts';
import { consultarGuiaReforma } from './reforma_guia.ts';
import { consultarBaseSintetizada } from './base_sintetizada.ts';
import { type FormatoSuporte, lerFormatoSuporte } from './formato_suporte.ts';

export type ModoConversacao =
  | 'respiro_humano'
  | 'destrave_rapido'
  | 'legislacao_base'
  | 'consultor_tributario'
  | 'investigacao_guiada'
  | 'fora_da_base';

export interface RespostaConversacional {
  modo: ModoConversacao;
  resposta: string;
  passos: string[];
  /** Os campos vão inteiros (menu, rota e grau): é o que a tela mostra. */
  campos: (CampoAfetado & { motivo: string })[];
  sugestoes?: string[];
  /** Só quando a base não responde; o site esconde campos e fontes. */
  cobertura?: 'sem_base';
  /** Rejeição identificada: a mesma estrutura que a IA preenche. */
  suporte?: FormatoSuporte;
}

const RE_SAUDACAO =
  /^\s*(oi+|ol[aá]+|bom dia|boa tarde|boa noite|e a[ií]|opa|fala)(\s*[,!.]?\s*(tudo bem|td bem|como vai|pessoal|equipe))?\s*[!?.]*\s*$/i;
const RE_AGRADECIMENTO =
  /^\s*(valeu|obrigad[oa]|muito obrigad[oa]|vlw|tmj|deu certo|funcionou|resolveu|show|perfeito|beleza|blz)\s*[!?.]*\s*$/i;
const RE_CONSULTOR_TRIBUTARIO =
  /\b(boletim|artigo|parecer|leitura|contra[-\s]?leitura|contraletura|an[aá]lise tribut[aá]ria|comparativo|impacto tribut[aá]rio|consultor)\b/i;

function limparTexto(s: string | null | undefined): string {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

function limparRuidoSefaz(s: string | null | undefined): string {
  return limparTexto(s)
    .replace(/\[chNFe:[^\]]+\]/gi, '')
    .replace(/\[nRec:[^\]]+\]/gi, '')
    .replace(/\bEfeito\s+Descri[çc][aã]o\s+Erro\s+[A-Z0-9-]+\s+[\d/]+\s+Acesso\s+BD\s+[A-Z]+\s*\([^)]+\)\s*:\s*[–-]?\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extrairCamposConversa(campos: CampoAfetado[]): (CampoAfetado & { motivo: string })[] {
  return (campos || []).slice(0, 5).map((c) => ({
    ...c,
    motivo: c.tags?.length ? `Tags relacionadas: ${c.tags.join(', ')}` : 'Campo mapeado para este cenário no CAVOK.',
  }));
}

/** Base sintetizada da rejeição: casa pelo código, não pelas palavras da mensagem. */
function passosDoCodigo(codigo: string | null | undefined): string[] {
  return (codigo && consultarBaseSintetizada(codigo)?.passos) || [];
}

const caminhoDoCampo = (c: CampoAfetado) => `${c.menu || c.tela} > ${c.campo}`;

/** O formato do Copiloto para uma rejeição, só com o que a base traz. */
function suporteDaRejeicao(causa: string, passos: string[], campos: CampoAfetado[], atencao: string): FormatoSuporte {
  const certos = campos.filter((c) => c.grau === 'afetado');
  const citar = (certos.length ? certos : campos).slice(0, 3).map(caminhoDoCampo).join('; ');
  return lerFormatoSuporte({
    cenario: 'solucao',
    causa_raiz: causa,
    onde_ajustar: citar
      ? `${certos.length ? '' : 'Possíveis campos, para conferir: '}${citar}.`
      : 'A base ainda não tem a tela do CAVOK mapeada para esta rejeição.',
    como_resolver: passos,
    ponto_atencao: atencao,
  });
}

/**
 * Monta uma resposta conversacional determinística (sem IA / sem alucinação)
 * a partir exclusivamente do que foi encontrado na base (regras, legislações,
 * leis complementares, trechos, cálculos e campos do CAVOK).
 */
export function montarConversacaoBase(params: {
  material: Material;
  campos: CampoAfetado[];
  resumo: string;
  docType?: string | null;
  avisosVigencia?: string[];
  divergencias?: { tipo?: string; descricao?: string }[];
  telasOpcoes?: string[];
  /** A pergunta não é do assunto do chat: o que a busca achou é coincidência. */
  foraDoTema?: boolean;
}): RespostaConversacional {
  const { material, campos, resumo, docType, avisosVigencia = [], divergencias = [], telasOpcoes = [] } = params;
  const pergunta = limparTexto(material.pergunta);

  // 1. Respiro humano: saudação ou agradecimento sem acionar base à toa.
  if (RE_SAUDACAO.test(pergunta)) {
    return {
      modo: 'respiro_humano',
      resposta:
        'Oi! Aqui é o KMM Fiscal. Me manda o código da rejeição, a dúvida da legislação ou o campo que está travando no CAVOK que a gente já vê direto na base.',
      passos: [],
      campos: [],
    };
  }
  if (RE_AGRADECIMENTO.test(pergunta)) {
    return {
      modo: 'respiro_humano',
      resposta: 'Boa, problema a menos! Se pintar o próximo erro ou dúvida fiscal, só chamar.',
      passos: [],
      campos: [],
    };
  }

  if (params.foraDoTema) {
    return {
      modo: 'fora_da_base',
      cobertura: 'sem_base',
      resposta: 'Aqui eu só respondo sobre documentos fiscais, tributos e o CAVOK. Se a dúvida for sobre isso, mande o código da rejeição, o nome do campo ou a mensagem de erro.',
      passos: [],
      campos: [],
    };
  }

  const camposOut = extrairCamposConversa(campos);
  const passos: string[] = [];

  // 1b. Especialização Tributária (com suporte a continuação de conversa e cálculo rápido por fora)
  const ultimaCliente = (material.conversa || [])
    .filter((t) => /^Cliente:/i.test(t))
    .slice(-1)[0]
    ?.replace(/^Cliente:\s*/i, '');
  const perguntaContexto =
    pergunta.length < 45 && ultimaCliente ? `${ultimaCliente} ${pergunta}` : pergunta;

  const guiaReforma = consultarGuiaReforma(perguntaContexto);
  const sintese = consultarBaseSintetizada(perguntaContexto);
  const temXmlColado = /<[A-Za-z0-9_:-]+>/.test(pergunta);
  const matchCalc = /\b(quanto d[aá]|calcul[ae]|simula|valor)\b/i.test(pergunta)
    ? pergunta.match(/(\d+(?:[.,]\d{1,2})?)/)
    : null;
  const temConteudoBase =
    guiaReforma.length > 0 ||
    Boolean(sintese) ||
    material.trechos.length > 0 ||
    (material.duvidas?.length || 0) > 0 ||
    material.regrasPorTermo.length > 0 ||
    material.regrasCavok.length > 0 ||
    Boolean(limparTexto(material.calculo));

  if (RE_CONSULTOR_TRIBUTARIO.test(pergunta) || (material.regrasDoCodigo.length === 0 && temConteudoBase)) {
    const ehConceitual = /\b(como funciona|o que [eé]|quais s[aã]o|quando|para que serve|explica|resumo|cronograma|transi[çc][aã]o|simples nacional)\b/i.test(
      perguntaContexto,
    );
    const linhas: string[] = [];
    const sugestoes: string[] = [];

    if (matchCalc) {
      const base = Number(matchCalc[1].replace(',', '.'));
      if (Number.isFinite(base) && base > 0) {
        const cbs2026 = (base * 0.009).toFixed(2).replace('.', ',');
        const ibs2026 = (base * 0.001).toFixed(2).replace('.', ',');
        linhas.push(
          `Simulação (ano de teste 2026, cálculo por fora sobre R$ ${base.toFixed(2).replace('.', ',')}): CBS (0,9%) = R$ ${cbs2026} | IBS (0,1%) = R$ ${ibs2026}.`,
        );
      }
    }

    if (sintese) {
      linhas.push(sintese.resposta);
      if (sintese.passos?.length) {
        passos.push(...sintese.passos);
      }
      if (sintese.sugestoes?.length) {
        sugestoes.push(...sintese.sugestoes);
      }
    } else if (guiaReforma.length > 0 && ehConceitual) {
      for (const g of guiaReforma.slice(0, 2)) {
        linhas.push(`${g.resumo} (${g.baseLegal})`);
      }
    } else {
      const leitura: string[] = [];
      for (const g of guiaReforma.slice(0, 1)) {
        leitura.push(`${g.resumo} (${g.baseLegal})`);
      }
      for (const d of (material.duvidas || []).slice(0, 2)) {
        const txt = typeof d === 'string' ? limparTexto(d) : limparTexto((d as { resposta?: string }).resposta);
        if (txt) leitura.push(comNomesAmigaveis(txt));
      }
      for (const t of material.trechos.slice(0, 2)) {
        const txt = limparTexto(t);
        if (txt) leitura.push(comNomesAmigaveis(txt));
      }
      if (leitura.length) {
        linhas.push(leitura.slice(0, 2).join(' '));
      } else {
        linhas.push(comNomesAmigaveis(limparTexto(resumo)));
      }
    }

    if (divergencias.length > 0 && divergencias[0].descricao) {
      linhas.push(`Atenção: ${limparTexto(divergencias[0].descricao)}`);
    }
    if (avisosVigencia.length > 0) {
      linhas.push(`Vigência: ${avisosVigencia[0]}`);
    }

    if (limparTexto(material.calculo)) {
      passos.push(`Exemplo de cálculo: ${limparTexto(material.calculo)}`);
    }
    for (const c of camposOut.filter((x) => x.grau === 'afetado')) {
      passos.push(`Conferir no CAVOK (${caminhoDoCampo(c)})`);
    }

    return {
      modo: 'consultor_tributario',
      resposta: linhas.join('\n\n'),
      passos,
      campos: camposOut,
      ...(sugestoes.length ? { sugestoes } : {}),
    };
  }

  // 2. Destrave rápido: código de rejeição identificado ou regra forte do CAVOK.
  if (material.regrasDoCodigo.length > 0) {
    const r = material.regrasDoCodigo[0];
    const cod = r.codigo_rejeicao ? `Rejeição ${r.codigo_rejeicao}` : 'Essa rejeição';
    const msg = limparRuidoSefaz(r.mensagem_oficial || r.descricao_regra);
    const desc = limparRuidoSefaz(r.descricao_regra);

    const partes: string[] = [];
    partes.push(
      msg
        ? `${cod}: ${comNomesAmigaveis(msg)}.`
        : `${cod} está ligada a uma validação oficial na base.`,
    );
    if (desc && desc !== msg) {
      partes.push(comNomesAmigaveis(desc));
    }

    for (const rc of material.regrasCavok.slice(0, 3)) {
      const sug = limparTexto(rc.correction_suggestion || rc.rule_desc);
      if (sug) {
        const onde = rc.screen_key && rc.field_label ? `${rc.screen_key} → ${rc.field_label}: ` : '';
        passos.push(`${onde}${comNomesAmigaveis(sug)}`);
      }
    }

    const causa = partes.join(' ');
    if (divergencias.length > 0 && divergencias[0].descricao) {
      partes.push(`Atenção à divergência na base: ${limparTexto(divergencias[0].descricao)}`);
    }
    if (avisosVigencia.length > 0) {
      partes.push(`Vigência: ${avisosVigencia[0]}`);
    }

    if (!passos.length) passos.push(...passosDoCodigo(r.codigo_rejeicao));
    const atencao = [
      divergencias[0]?.descricao ? limparTexto(divergencias[0].descricao) : '',
      avisosVigencia[0] || '',
    ].filter(Boolean).join(' ');

    return {
      modo: 'destrave_rapido',
      resposta: partes.join(' '),
      passos,
      campos: camposOut,
      suporte: suporteDaRejeicao(causa, passos, camposOut, atencao),
    };
  }

  // 3. Legislação, Leis Complementares, Reforma, Dúvidas aprovadas ou Trechos da base.
  const temTrechos = material.trechos.length > 0;
  const temDuvidas = (material.duvidas?.length || 0) > 0;
  const temRegrasTermo = material.regrasPorTermo.length > 0;
  const temRegrasCavok = material.regrasCavok.length > 0;
  const temCalculo = Boolean(limparTexto(material.calculo));

  if (temTrechos || temDuvidas || temRegrasTermo || temRegrasCavok || temCalculo) {
    // Se há múltiplas regras por termo sem código específico e sem trecho/dúvida dominante, guia o usuário.
    if (!temTrechos && !temDuvidas && !temCalculo && !temRegrasCavok && material.regrasPorTermo.length >= 2) {
      const opcoes = material.regrasPorTermo
        .slice(0, 3)
        .map((r) => `${r.codigo_rejeicao ? `Rejeição ${r.codigo_rejeicao}` : 'Regra'}: ${limparTexto(r.mensagem_oficial || r.descricao_regra)}`)
        .join(' | ');
      return {
        modo: 'investigacao_guiada',
        resposta: `Achei mais de uma regra parecida na base${docType ? ` para ${docType.toUpperCase()}` : ''}: ${opcoes}. Qual delas é o seu caso?`,
        passos: [],
        campos: camposOut,
      };
    }

    const partes: string[] = [];
    const textoBase = limparTexto(resumo);
    if (textoBase) {
      partes.push(comNomesAmigaveis(textoBase));
    }

    if (temDuvidas) {
      for (const d of (material.duvidas || []).slice(0, 2)) {
        const txt = typeof d === 'string' ? limparTexto(d) : limparTexto((d as { resposta?: string }).resposta);
        if (txt && !partes.some((p) => p.includes(txt.slice(0, 40)))) {
          partes.push(comNomesAmigaveis(txt));
        }
      }
    }

    if (temTrechos) {
      for (const t of material.trechos.slice(0, 3)) {
        const txt = limparTexto(t);
        if (txt && !partes.some((p) => p.includes(txt.slice(0, 40)))) {
          partes.push(comNomesAmigaveis(txt));
        }
      }
    }

    if (temRegrasTermo) {
      for (const r of material.regrasPorTermo.slice(0, 2)) {
        const txt = limparTexto(r.mensagem_oficial || r.descricao_regra);
        if (txt) {
          const prefixo = r.codigo_rejeicao ? `Rejeição ${r.codigo_rejeicao}: ` : '';
          passos.push(`${prefixo}${comNomesAmigaveis(txt)}`);
        }
      }
    }

    if (temRegrasCavok) {
      for (const rc of material.regrasCavok.slice(0, 3)) {
        const sug = limparTexto(rc.correction_suggestion || rc.rule_desc);
        if (sug) {
          const onde = rc.screen_key && rc.field_label ? `${rc.screen_key} → ${rc.field_label}: ` : '';
          passos.push(`${onde}${comNomesAmigaveis(sug)}`);
        }
      }
    }

    if (temCalculo) {
      passos.push(`Exemplo de cálculo da base: ${limparTexto(material.calculo)}`);
    }
    if (avisosVigencia.length > 0) {
      partes.push(`Vigência: ${avisosVigencia[0]}`);
    }
    if (divergencias.length > 0 && divergencias[0].descricao) {
      partes.push(`Divergência identificada: ${limparTexto(divergencias[0].descricao)}`);
    }

    return {
      modo: 'legislacao_base',
      resposta: partes.join('\n\n'),
      passos,
      campos: camposOut,
    };
  }

  // 4. Fora da base: honestidade construtiva sem inventar.
  return {
    modo: 'fora_da_base',
    cobertura: 'sem_base',
    resposta: 'Não encontrei esse cenário ou código documentado na base ainda — prefiro não chutar. Se puder colar a mensagem completa do erro ou detalhar a operação, eu verifico para você.',
    passos: [],
    campos: [],
  };
}
