export interface MapeamentoTagFocusCavok {
  tagSefaz: string;
  tagFocus: string;
  campoCavok: string;
  padrao: RegExp;
}

export const MAPA_TAGS_FOCUS_CAVOK: MapeamentoTagFocusCavok[] = [
  {
    tagSefaz: 'CST (gIBSCBS)',
    tagFocus: 'ibs_cbs_cst',
    campoCavok: 'tabela2 → IBS/CBS: Situação Tributária',
    padrao: /\b(cst|ibs_cbs_cst|gibscbs)\b/i,
  },
  {
    tagSefaz: 'cClassTrib',
    tagFocus: 'ibs_cbs_class_trib',
    campoCavok: 'tabela2 → IBS/CBS: Situação Tributária e cClassTrib',
    padrao: /\b(cclasstrib|ibs_cbs_class_trib)\b/i,
  },
  {
    tagSefaz: 'pCBS / vCBS',
    tagFocus: 'cbs_aliquota / cbs_valor',
    campoCavok: 'nfe → Alíquota da CBS (pCBS) / Valor CBS',
    padrao: /\b(pcbs|vcbs|cbs_aliquota|cbs_valor|cbs)\b/i,
  },
  {
    tagSefaz: 'pIBSUF / vIBSUF',
    tagFocus: 'ibs_uf_aliquota / ibs_uf_valor',
    campoCavok: 'nfe → Alíquota IBS UF / Valor IBS UF',
    padrao: /\b(pibsuf|vibsuf|ibs_uf_aliquota|ibs_uf_valor|ibs)\b/i,
  },
  {
    tagSefaz: 'gRed (pRedAliq / pAliqEfet)',
    tagFocus: 'ibs_cbs_reducao_aliquota',
    campoCavok: 'tabela2 → Redução de alíquota (gRed)',
    padrao: /\b(gred|predaliq|paliqefet|ibs_cbs_reducao)\b/i,
  },
  {
    tagSefaz: 'NCM',
    tagFocus: 'codigo_ncm',
    campoCavok: 'produto → NCM',
    padrao: /\b(ncm|codigo_ncm|778|779)\b/i,
  },
  {
    tagSefaz: 'CFOP',
    tagFocus: 'cfop',
    campoCavok: 'nfe → CFOP / Natureza da Operação',
    padrao: /\b(cfop)\b/i,
  },
  {
    tagSefaz: 'cTribNac (DPS / NFS-e)',
    tagFocus: 'codigo_tributacao_nacional_iss / item_lista_servico',
    campoCavok: 'nfse → Código de Tributação Nacional (cTribNac)',
    padrao: /\b(ctribnac|codigo_tributacao|dps|nfs-?e)\b/i,
  },
];

/**
 * Agente Validador de Tags (SEFAZ × Focus × CAVOK):
 * Cruza as tags do XML oficial da SEFAZ com os campos da API Focus e as telas do CAVOK.
 */
export function validarTagsFocusCavok(texto: string): string[] {
  const achados = MAPA_TAGS_FOCUS_CAVOK.filter((m) => m.padrao.test(texto));
  return achados.slice(0, 4).map(
    (m) => `SEFAZ (${m.tagSefaz}) ↔ Focus (${m.tagFocus}) ↔ CAVOK (${m.campoCavok})`,
  );
}
