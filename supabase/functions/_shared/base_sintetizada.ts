export interface ConhecimentoSintetizado {
  chave: RegExp;
  resposta: string;
  passos?: string[];
  sugestoes?: string[];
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
  {
    chave: /\b(nf-?e|nota fiscal eletr[oô]nica|modelo 55|danfe|nota travada|n[aã]o transmite|n[aã]o autoriza|rejeitou total|total diferente)\b/i,
    resposta:
      'Na NF-e (modelo 55), os grupos de IBS e CBS entram por item (com CST, cClassTrib, base de cálculo, alíquota e valor) e são totalizados nos totais da nota, calculados por fora do valor dos produtos. Erros comuns vêm de divergência entre NCM, CST/cClassTrib, alíquota efetiva ou soma dos totais.',
    passos: ['Conferir CST/cClassTrib do item, grupo gIBSCBS e totais no CAVOK.'],
    sugestoes: ['Como funciona a devolução na NF-e?', 'Como tratar CFOP e CST?', 'E no Simples Nacional?'],
  },
  {
    chave: /\b(nfs-?e|nota fiscal de servi[çc]o|iss|lc 116|servi[çc]o)\b/i,
    resposta:
      'Na NFS-e, a emissão segue o padrão nacional via DPS (Declaração de Prestação de Serviços), exigindo código de tributação nacional (cTribNac), local de incidência no destino/prestação conforme a regra do serviço e destaque separado de IBS e CBS durante a transição gradual do ISS.',
    passos: ['Conferir código de serviço (cTribNac/NBS), município de incidência e destaque IBS/CBS no CAVOK.'],
    sugestoes: ['Como substituir uma NFS-e?', 'Como fica o IBS/CBS na NFS-e?', 'E no Simples Nacional?'],
  },
  {
    chave: /\b(cfop|natureza da opera[çc][aã]o)\b/i,
    resposta:
      'O CFOP identifica a natureza da operação (venda, devolução, remessa, transferência) e precisa estar alinhado ao CST/CSOSN e ao cClassTrib do item. CFOP de devolução ou operação isenta com CST tributado gera divergência na validação da SEFAZ.',
    passos: ['Validar CFOP × CST/cClassTrib na regra fiscal do item no CAVOK.'],
  },
  {
    chave: /\b(devolu[çc][aã]o|nota de cr[eé]dito|estorno)\b/i,
    resposta:
      'Na devolução de mercadoria ou emissão de nota de crédito/débito, os valores e alíquotas de IBS/CBS devem espelhar a operação original referenciada (chave de acesso), ajustando o crédito/débito na apuração assistida.',
    passos: ['Informar a chave da NF-e referenciada e conferir a finalidade de devolução/crédito no CAVOK.'],
  },
  {
    chave: /\b(cancelamento|substitui[çc][aã]o|carta de corre[çc][aã]o|cc-?e)\b/i,
    resposta:
      'Na NF-e, o cancelamento só é aceito dentro do prazo legal e sem circulação; erros de valor ou imposto exigem nota complementar ou de ajuste (CC-e não altera valores). Na NFS-e Nacional, a correção de dados da DPS é feita por substituição de NFS-e.',
  },
  {
    chave: /\b(conting[eê]ncia|epec|svc-?an|svc-?rs)\b/i,
    resposta:
      'Em indisponibilidade da SEFAZ autorizadora, a NF-e pode ser emitida em contingência (SVC-AN, SVC-RS ou EPEC) mantendo a mesma numeração e série configuradas, com transmissão posterior obrigatória assim que o serviço normalizar.',
  },
  {
    chave: /\b(duplicidade|204|539)\b/i,
    resposta:
      'Duplicidade na NF-e (204/539) indica que já existe nota autorizada com o mesmo número/série/CNPJ. Se for exatamente a mesma nota (204), consulte e baixe o protocolo já autorizado; se mudou a chave (539), ajuste o número ou consulte a nota anterior antes de reenviar.',
    passos: ['Consultar a chave/número já autorizado no CAVOK antes de gerar novo envio.'],
  },
  {
    chave: /\b(schema|215|225|xml inv[aá]lido)\b/i,
    resposta:
      'Falha de schema XML (215/225) ocorre quando alguma tag obrigatória está ausente, vazia ou fora do padrão esperado pelo layout vigente (ex.: cClassTrib com tamanho errado ou tag de grupo IBS/CBS incompleta).',
    passos: ['Validar os campos obrigatórios do item e do destinatário no CAVOK antes de transmitir.'],
  },
  {
    chave: /\b(ncm|778|779)\b/i,
    resposta:
      'Rejeição de NCM (778/779) acontece quando o código NCM do produto não existe na tabela vigente da TIPI/SEFAZ ou está incompatível com a operação. Atualize o NCM no cadastro do produto antes de reemitir.',
    passos: ['Conferir e atualizar o NCM do produto no cadastro do CAVOK.'],
  },
  {
    chave: /\b(checklist|evitar rejei[çc][aã]o|antes de enviar|pr[eé]-envio)\b/i,
    resposta:
      'Checklist rápido antes de transmitir NF-e ou NFS-e: 1) NCM/NBS e CFOP válidos para a operação; 2) CST e cClassTrib compatíveis; 3) Alíquotas e totais de IBS/CBS calculados por fora sem somar indevidamente na base antiga; 4) Endereço e município do destinatário/prestação corretos.',
    passos: ['Validar NCM/CFOP', 'Conferir CST × cClassTrib', 'Checar totais de IBS/CBS no CAVOK'],
  },
];

export function consultarBaseSintetizada(pergunta: string): ConhecimentoSintetizado | null {
  return BASE_SINTETIZADA.find((item) => item.chave.test(pergunta)) || null;
}
