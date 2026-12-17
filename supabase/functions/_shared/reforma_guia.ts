/**
 * Base estruturada do Guia de Reforma Tributária do Consumo (Edição 17/12/2026)
 * EC 132/2023 · LC 214/2025 · LC 227/2026
 */
export interface TopicoReforma {
  chave: RegExp;
  titulo: string;
  resumo: string;
  baseLegal: string;
}

export const TOPICOS_REFORMA: TopicoReforma[] = [
  {
    chave: /\b(cbs|ibs|iva dual|imposto seletivo|\bis\b|ipi|reforma)\b/i,
    titulo: 'Estrutura dos novos tributos (IVA Dual + IS)',
    resumo:
      'A CBS (federal, substitui PIS/Cofins) e o IBS (compartilhado entre estados, municípios e DF, substitui ICMS/ISS) formam o IVA dual com tributação no destino, base ampla, não cumulatividade plena (crédito financeiro) e cálculo por fora. O Imposto Seletivo (IS) tem finalidade extrafiscal sobre bens e serviços prejudiciais à saúde ou ao meio ambiente.',
    baseLegal: 'EC nº 132/2023, LC nº 214/2025 e LC nº 227/2026',
  },
  {
    chave: /\b(transi[çc][aã]o|cronograma|2026|2027|2028|2029|2030|2031|2032|2033)\b/i,
    titulo: 'Cronograma oficial de transição (2026–2033)',
    resumo:
      '2026 é ano de teste (CBS 0,9% e IBS 0,1%, com compensação/dispensa se cumpridas as obrigações acessórias). Em 2027–2028 entra a cobrança efetiva da CBS, extinção de PIS/Cofins, redução do IPI a zero em regra (exceto ZFM) e início do IS. De 2029 a 2032 o IBS assume 10%, 20%, 30% e 40% da parcela de transição com redução proporcional de ICMS/ISS; em 2033 ocorre a implantação plena e extinção de ICMS/ISS.',
    baseLegal: 'EC nº 132/2023 e LC nº 214/2025',
  },
  {
    chave: /\b(cr[eé]dito|n[aã]o cumulatividade|ressarcimento|saldo credor)\b/i,
    titulo: 'Não cumulatividade e crédito financeiro',
    resumo:
      'O contribuinte pode apropriar créditos de IBS e CBS nas aquisições relacionadas à atividade econômica, desde que o documento fiscal esteja correto, a operação seja efetiva e o crédito não seja vedado (ex.: uso ou consumo pessoal). Não presuma crédito automático apenas pelo destaque na nota: valide enquadramento e regime do adquirente.',
    baseLegal: 'LC nº 214/2025',
  },
  {
    chave: /\b(simples nacional|optante)\b/i,
    titulo: 'Simples Nacional na Reforma',
    resumo:
      'O Simples Nacional é preservado. Empresas optantes podem recolher IBS/CBS dentro do regime unificado ou optar pelo recolhimento regular fora do Simples quando cabível, avaliando o impacto na transferência de créditos para clientes B2B e na própria apropriação de créditos.',
    baseLegal: 'LC nº 214/2025',
  },
  {
    chave: /\b(cesta b[aá]sica|cashback|al[ií]quota zero|redu[çc][aã]o|diferenciado|espec[ií]fico)\b/i,
    titulo: 'Regimes diferenciados, cesta básica e cashback',
    resumo:
      'A LC 214/2025 prevê alíquota zero para itens da cesta básica nacional, cashback para famílias de baixa renda e regimes específicos (combustíveis, serviços financeiros, planos de saúde, imóveis, cooperativas, hotelaria, bares/restaurantes). Benefícios não devem ser presumidos apenas pelo CNAE: exija conferência da classificação legal (NCM/NBS/cClassTrib).',
    baseLegal: 'LC nº 214/2025',
  },
  {
    chave: /\b(destino|c[aá]lculo por fora|base de c[aá]lculo|pre[çc]o)\b/i,
    titulo: 'Tributação no destino e cálculo por fora',
    resumo:
      'A receita do IBS pertence ao ente de destino, tornando críticos o endereço e a caracterização do adquirente/local de entrega. O cálculo por fora exige evidenciar CBS/IBS separadamente do preço na formação de custos, contratos e documentos fiscais.',
    baseLegal: 'EC nº 132/2023 e LC nº 214/2025',
  },
];

export function consultarGuiaReforma(pergunta: string): TopicoReforma[] {
  return TOPICOS_REFORMA.filter((t) => t.chave.test(pergunta)).slice(0, 2);
}
