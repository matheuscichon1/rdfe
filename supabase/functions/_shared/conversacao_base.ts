import { comNomesAmigaveis, type CampoAfetado, type Material } from './resumo_base.ts';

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
  campos: { tela: string; campo: string; motivo: string }[];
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

function extrairCamposConversa(campos: CampoAfetado[]): { tela: string; campo: string; motivo: string }[] {
  return (campos || []).slice(0, 5).map((c) => ({
    tela: c.tela,
    campo: c.campo,
    motivo: c.tags?.length ? `Tags relacionadas: ${c.tags.join(', ')}` : 'Campo mapeado para este cenário no CAVOK.',
  }));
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

  const camposOut = extrairCamposConversa(campos);
  const passos: string[] = [];

  // 1b. Especialização Tributária (automática para dúvidas tributárias/legislativas sem código específico,
  // ou quando o usuário pede explicitamente boletim/artigo/leitura).
  const temConteudoBase =
    material.trechos.length > 0 ||
    (material.duvidas?.length || 0) > 0 ||
    material.regrasPorTermo.length > 0 ||
    material.regrasCavok.length > 0 ||
    Boolean(limparTexto(material.calculo));

  if (RE_CONSULTOR_TRIBUTARIO.test(pergunta) || (material.regrasDoCodigo.length === 0 && temConteudoBase)) {
    const leitura: string[] = [];
    for (const d of (material.duvidas || []).slice(0, 2)) {
      const txt = typeof d === 'string' ? limparTexto(d) : limparTexto((d as { resposta?: string }).resposta);
      if (txt) leitura.push(comNomesAmigaveis(txt));
    }
    for (const t of material.trechos.slice(0, 3)) {
      const txt = limparTexto(t);
      if (txt) leitura.push(comNomesAmigaveis(txt));
    }
    for (const r of [...material.regrasDoCodigo, ...material.regrasPorTermo].slice(0, 2)) {
      const txt = limparTexto(r.mensagem_oficial || r.descricao_regra);
      if (txt) {
        leitura.push(`${r.codigo_rejeicao ? `Rejeição ${r.codigo_rejeicao}: ` : ''}${comNomesAmigaveis(txt)}`);
      }
    }

    if (leitura.length === 0 && !limparTexto(resumo)) {
      return {
        modo: 'fora_da_base',
        resposta:
          'Não encontrei base normativa suficiente para montar esse boletim/parecer sem inventar dados. Me informe o tema específico (ex.: IBS/CBS, LC 214/2025, NT ou código de rejeição) que eu cruzo tudo o que temos na base.',
        passos: [],
        campos: [],
      };
    }

    const contraLeitura: string[] = [];
    for (const div of divergencias) {
      if (div.descricao) contraLeitura.push(`Divergência: ${limparTexto(div.descricao)}`);
    }
    for (const av of avisosVigencia) {
      contraLeitura.push(`Vigência: ${av}`);
    }
    for (const rc of material.regrasCavok.slice(0, 3)) {
      const sug = limparTexto(rc.correction_suggestion || rc.rule_desc);
      if (sug) {
        const onde = rc.screen_key && rc.field_label ? `${rc.screen_key} → ${rc.field_label}: ` : '';
        contraLeitura.push(`${onde}${comNomesAmigaveis(sug)}`);
      }
    }
    if (contraLeitura.length === 0) {
      contraLeitura.push('Sem divergências ou alertas de vigência registrados na base para este recorte.');
    }

    const ehBoletimOuArtigo = /\b(boletim|artigo|parecer)\b/i.test(pergunta);
    const cabecalho = ehBoletimOuArtigo
      ? `**${/\bartigo\b/i.test(pergunta) ? 'Artigo Técnico' : 'Boletim Tributário'} — KMM Fiscal**${docType ? ` (${docType.toUpperCase()})` : ''}`
      : `**Análise Tributária (Leitura × Contra-leitura)**${docType ? ` — ${docType.toUpperCase()}` : ''}`;

    const corpo = [
      cabecalho,
      `**Leitura da Base / Norma:**\n${leitura.length ? leitura.map((l) => `- ${l}`).join('\n') : comNomesAmigaveis(limparTexto(resumo))}`,
      `**Contra-leitura & Pontos de Atenção:**\n${contraLeitura.map((c) => `- ${c}`).join('\n')}`,
    ];

    if (limparTexto(material.calculo)) {
      passos.push(`Exemplo de cálculo da base: ${limparTexto(material.calculo)}`);
    }
    for (const c of camposOut) {
      passos.push(`Conferir no CAVOK (${c.tela} → ${c.campo})`);
    }

    return {
      modo: 'consultor_tributario',
      resposta: corpo.join('\n\n'),
      passos,
      campos: camposOut,
    };
  }

  // 2. Destrave rápido: código de rejeição identificado ou regra forte do CAVOK.
  if (material.regrasDoCodigo.length > 0) {
    const r = material.regrasDoCodigo[0];
    const cod = r.codigo_rejeicao ? `Rejeição ${r.codigo_rejeicao}` : 'Essa rejeição';
    const msg = limparTexto(r.mensagem_oficial || r.descricao_regra);
    const desc = limparTexto(r.descricao_regra);

    const partes: string[] = [];
    partes.push(
      msg
        ? `${cod} bate direto nisso: ${comNomesAmigaveis(msg)}.`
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

    if (divergencias.length > 0 && divergencias[0].descricao) {
      partes.push(`Atenção à divergência na base: ${limparTexto(divergencias[0].descricao)}`);
    }
    if (avisosVigencia.length > 0) {
      partes.push(`Vigência: ${avisosVigencia[0]}`);
    }
    if (telasOpcoes.length > 0 && !camposOut.length) {
      partes.push(`Em qual tela do CAVOK isso apareceu (${telasOpcoes.slice(0, 4).join(', ')})?`);
    }

    return {
      modo: 'destrave_rapido',
      resposta: partes.join(' '),
      passos,
      campos: camposOut,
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
  const docHint = docType ? ` em ${docType.toUpperCase()}` : '';
  return {
    modo: 'fora_da_base',
    resposta: `Dei uma varrida na base${docHint} e não encontrei esse cenário ou código documentado aqui ainda — prefiro não chutar. Me diz qual documento está emitindo (NF-e, NFS-e, CT-e OS) e, se houver, o código exato da rejeição para eu buscar mais perto.`,
    passos: [],
    campos: [],
  };
}
