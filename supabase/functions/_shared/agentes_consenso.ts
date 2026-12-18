import { comNomesAmigaveis, type CampoAfetado, type Material } from './resumo_base.ts';
import { consultarGuiaReforma } from './reforma_guia.ts';
import { validarTagsFocusCavok } from './agente_validador_tags.ts';

export interface ParecerAgente {
  agente: 'sefaz_norma' | 'cavok_operacao' | 'auditor_divergencia' | 'validador_tags';
  titulo: string;
  entendimento: string[];
}

export interface ConsensoAgentes {
  agentes: ParecerAgente[];
  houveDivergencia: boolean;
  confianca: 'alta' | 'media' | 'baixa';
  ensinoCruzado: string[];
  sinteseParaIA: string;
}

function limpar(s: string | null | undefined): string {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

/**
 * Orquestra 3 agentes determinísticos sobre o Material da base:
 * 1. Agente Normativo SEFAZ: foca no que o validador da SEFAZ exige.
 * 2. Agente Operacional CAVOK: traduz para telas, campos e preenchimento.
 * 3. Agente Auditor de Divergência: cruza os dois entendimentos, resolve
 *    conflitos (sempre priorizando a regra vigente da SEFAZ) e ensina a data.ia.
 */
export function executarConsensoAgentes(params: {
  material: Material;
  campos: CampoAfetado[];
  avisosVigencia?: string[];
  divergencias?: { tipo?: string; descricao?: string }[];
}): ConsensoAgentes {
  const { material, campos, avisosVigencia = [], divergencias = [] } = params;

  // 1. Agente Normativo SEFAZ
  const entSefaz: string[] = [];
  for (const r of [...material.regrasDoCodigo, ...material.regrasPorTermo].slice(0, 3)) {
    const msg = limpar(r.mensagem_oficial || r.descricao_regra);
    if (msg) {
      entSefaz.push(`${r.codigo_rejeicao ? `[SEFAZ ${r.codigo_rejeicao}] ` : ''}${comNomesAmigaveis(msg)}`);
    }
  }
  for (const t of material.trechos.slice(0, 2)) {
    const txt = limpar(t);
    if (txt) entSefaz.push(comNomesAmigaveis(txt));
  }
  for (const g of consultarGuiaReforma(material.pergunta)) {
    entSefaz.push(`${g.titulo} (${g.baseLegal}): ${g.resumo}`);
  }

  // 2. Agente Operacional CAVOK
  const entCavok: string[] = [];
  for (const rc of material.regrasCavok.slice(0, 3)) {
    const sug = limpar(rc.correction_suggestion || rc.rule_desc);
    if (sug) {
      const onde = rc.screen_key && rc.field_label ? `${rc.screen_key} → ${rc.field_label}: ` : '';
      entCavok.push(`${onde}${comNomesAmigaveis(sug)}`);
    }
  }
  for (const c of campos.slice(0, 3)) {
    entCavok.push(`Campo ${c.tela} → ${c.campo}${c.tags?.length ? ` (${c.tags.join(', ')})` : ''}`);
  }

  // 3. Agente Auditor de Divergência (ensino cruzado entre os agentes)
  const ensinoCruzado: string[] = [];
  for (const d of divergencias) {
    if (d.descricao) {
      ensinoCruzado.push(`Divergência detectada: ${limpar(d.descricao)}. Prevalece a exigência oficial da SEFAZ.`);
    }
  }
  for (const av of avisosVigencia) {
    ensinoCruzado.push(`Regra de vigência SEFAZ: ${av}`);
  }
  if (entSefaz.length > 0 && entCavok.length === 0) {
    ensinoCruzado.push(
      'Agente SEFAZ identificou a exigência normativa, mas ainda não há campo do CAVOK mapeado; orientar conferência manual na tela do documento.',
    );
  } else if (entSefaz.length === 0 && entCavok.length > 0) {
    ensinoCruzado.push(
      'Agente CAVOK encontrou mapeamento de tela, mas sem regra oficial da SEFAZ vinculada neste recorte; validar retorno completo da SEFAZ.',
    );
  }

  const houveDivergencia = divergencias.length > 0 || (entSefaz.length > 0) !== (entCavok.length > 0);
  const confianca: 'alta' | 'media' | 'baixa' =
    entSefaz.length > 0 && entCavok.length > 0 && !houveDivergencia
      ? 'alta'
      : entSefaz.length > 0 || entCavok.length > 0
      ? 'media'
      : 'baixa';

  const entValidador = validarTagsFocusCavok(
    `${material.pergunta} ${entSefaz.join(' ')} ${entCavok.join(' ')}`,
  );

  const agentes: ParecerAgente[] = [
    { agente: 'sefaz_norma', titulo: 'Agente Normativo SEFAZ', entendimento: entSefaz },
    { agente: 'cavok_operacao', titulo: 'Agente Operacional CAVOK', entendimento: entCavok },
    { agente: 'validador_tags', titulo: 'Agente Validador (SEFAZ × Focus × CAVOK)', entendimento: entValidador },
    { agente: 'auditor_divergencia', titulo: 'Agente Auditor (Ensino Cruzado)', entendimento: ensinoCruzado },
  ];

  const blocos: string[] = [];
  if (entSefaz.length) blocos.push(`SEFAZ exige: ${entSefaz[0]}`);
  if (entCavok.length) blocos.push(`CAVOK ajusta: ${entCavok[0]}`);
  if (ensinoCruzado.length) blocos.push(`Consenso: ${ensinoCruzado[0]}`);

  return {
    agentes,
    houveDivergencia,
    confianca,
    ensinoCruzado,
    sinteseParaIA: blocos.join(' | '),
  };
}
