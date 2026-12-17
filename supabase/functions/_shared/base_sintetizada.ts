export interface ConhecimentoSintetizado {
  chave: RegExp;
  resposta: string;
  passos?: string[];
}

/**
 * Base sintetizada pelos agentes (SEFAZ + CAVOK + Auditor):
 * respostas diretas e consolidadas para evitar despejo de trechos crus.
 */
export const BASE_SINTETIZADA: ConhecimentoSintetizado[] = [
  {
    chave: /\b(cclasstrib|cst|situa[çc][aã]o tribut[aá]ria)\b/i,
    resposta:
      'O CST do IBS/CBS define a situação tributária da operação, e o cClassTrib detalha o enquadramento legal específico (como alíquota zero, redução, diferimento ou regime específico). Os dois precisam bater com a operação e o NCM/NBS do item para não gerar rejeição na SEFAZ.',
    passos: ['Conferir CST e cClassTrib na parametrização do item no CAVOK.'],
  },
  {
    chave: /\b(split payment|pagamento dividido)\b/i,
    resposta:
      'No split payment, a parcela de IBS e CBS é separada automaticamente no momento da liquidação financeira da operação e recolhida direto aos cofres públicos, vinculada ao documento fiscal eletrônico.',
  },
  {
    chave: /\b(nfs-?e nacional|dps|padr[aã]o nacional)\b/i,
    resposta:
      'A NFS-e de padrão nacional usa a Declaração de Prestação de Serviços (DPS) como documento de entrada, unificando layout, código de serviço e destaque de IBS/CBS na prestação de serviços.',
  },
  {
    chave: /\b(ct-?e\s*os|cteos)\b/i,
    resposta:
      'No CT-e OS (modelo 67), os grupos de IBS/CBS seguem a regra de cálculo por fora sobre o valor da prestação de serviço de transporte de pessoas, valores ou excesso de bagagem, sem incluir os novos tributos na base de vPrest.',
  },
  {
    chave: /\b(gred|redu[çc][aã]o de al[ií]quota|al[ií]quota efetiva)\b/i,
    resposta:
      'Quando a operação tem redução de alíquota (grupo gRed), a alíquota efetiva do IBS/CBS resulta da aplicação do percentual de redução sobre a alíquota cheia. Se o percentual ou o cálculo da alíquota efetiva divergir da tabela vigente para o cClassTrib, a SEFAZ rejeita a nota.',
  },
  {
    chave: /\b(gcompragov|compra governamental)\b/i,
    resposta:
      'O grupo gCompraGov só deve ser informado em operações destinadas a órgãos da administração pública sujeitas ao regime específico de compras governamentais, aplicando o redutor previsto na LC 214/2025.',
  },
  {
    chave: /\b(gmono|monof[aá]sico|combust[ií]ve[il]s?)\b/i,
    resposta:
      'No regime monofásico (grupo gMono, aplicado a combustíveis e operações específicas), a incidência concentra-se em uma etapa da cadeia com alíquota ad rem ou específica, exigindo CST/cClassTrib compatível e sem destaque comum em duplicidade.',
  },
  {
    chave: /\b(zona franca|zfm|[aá]rea de livre com[eé]rcio|alc)\b/i,
    resposta:
      'A Zona Franca de Manaus (ZFM) e as Áreas de Livre Comércio mantêm tratamento constitucional diferenciado na Reforma Tributária, preservando o diferencial competitivo com regras próprias de IPI, IBS e CBS na LC 214/2025.',
  },
];

export function consultarBaseSintetizada(pergunta: string): ConhecimentoSintetizado | null {
  return BASE_SINTETIZADA.find((item) => item.chave.test(pergunta)) || null;
}
