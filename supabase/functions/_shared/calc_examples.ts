// Exemplos de cálculo passo a passo para o modo "Perguntar".
//
// Determinístico: as contas saem daqui, não de um modelo de linguagem, e
// cada exemplo traz a base legal que de fato o sustenta. Quando a regra
// depende da UF (DIFAL, redução de base), o exemplo diz isso em vez de
// escolher uma variante como se fosse a única.

export type CalcTopic =
  | 'icms_simples'
  | 'icms_reducao'
  | 'icms_st'
  | 'difal'
  | 'ipi'
  | 'pis_cofins'
  | 'ibs_cbs';

export interface CalcInputs {
  valor: number;
  frete: number;
  seguro: number;
  outras: number;
  desconto: number;
  aliquota: number; // ICMS interna (%)
  aliquotaInter: number; // ICMS interestadual (%)
  ipi: number; // alíquota do IPI (%)
  mva: number; // %
  reducao: number; // % de redução da base
  pis: number;
  cofins: number;
  cbs: number;
  ibs: number;
}

export interface CalcLine {
  rotulo: string;
  valor: string;
  tag?: string;
}

export interface CalcStep {
  rotulo: string;
  formula: string;
  conta: string;
  resultado: string;
  tag?: string;
}

export interface LegalRef {
  norma: string;
  dispositivo: string;
  assunto: string;
}

export interface CalcExample {
  topico: CalcTopic;
  titulo: string;
  resumo: string;
  premissas: CalcLine[];
  passos: CalcStep[];
  resultado: CalcLine[];
  observacoes: string[];
  base_legal: LegalRef[];
  valores_da_pergunta: string[];
}

const DEFAULTS: CalcInputs = {
  valor: 1000,
  frete: 100,
  seguro: 0,
  outras: 0,
  desconto: 50,
  aliquota: 18,
  aliquotaInter: 12,
  ipi: 10,
  mva: 40,
  reducao: 20,
  pis: 1.65,
  cofins: 7.6,
  cbs: 0.9,
  ibs: 0.1,
};

function norm(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Arredonda como a NF-e: 2 casas, meio para cima. */
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function brl(n: number): string {
  return round2(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function pct(n: number): string {
  return `${n.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%`;
}

/**
 * Só vira exemplo de cálculo quando a pergunta pede uma conta ("como
 * calcula", "base de cálculo", "exemplo") sobre um tributo conhecido.
 */
export function detectCalcTopic(question: string): CalcTopic | null {
  const q = norm(question);
  const wantsCalc = /calcul|base de calculo|\bbc\b|como (se )?(chega|encontra|apura|acha)|exemplo|quanto (da|fica|e)|formula/.test(q);
  if (!wantsCalc) return null;
  if (/\bdifal\b|diferencial de aliquota|partilha/.test(q)) return 'difal';
  if (/\bst\b|icms[- ]?st|substituicao tributaria|\bmva\b|\biva\b/.test(q)) return 'icms_st';
  if (/reducao (da |de )?base|base reduzida|\bpredbc\b|cst 20\b/.test(q)) return 'icms_reducao';
  if (/\bibs\b|\bcbs\b|reforma tributaria/.test(q)) return 'ibs_cbs';
  if (/\bpis\b|\bcofins\b/.test(q)) return 'pis_cofins';
  if (/\bipi\b/.test(q) && !/\bicms\b/.test(q)) return 'ipi';
  if (/\bicms\b/.test(q)) return 'icms_simples';
  return null;
}

function parseNumberBr(raw: string): number | null {
  let s = raw.trim();
  if (!s) return null;
  // "1.234,56" → 1234.56 ; "1234.56" → 1234.56 ; "1.234" → 1234
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const NUM = '(\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?|\\d+(?:[.,]\\d+)?)';

/** Valores citados na pergunta ("produto de 2.500,00", "alíquota 12%"). */
export function parseCalcInputs(question: string): { inputs: CalcInputs; informados: string[] } {
  const q = norm(question);
  const inputs: CalcInputs = { ...DEFAULTS };
  const informados: string[] = [];
  const grab = (key: keyof CalcInputs, label: string, re: RegExp) => {
    const m = q.match(re);
    if (!m) return;
    const n = parseNumberBr(m[1]);
    if (n === null || n < 0) return;
    inputs[key] = n;
    informados.push(label);
  };
  grab('valor', 'valor', new RegExp(`(?:valor(?: dos?)?(?: produtos?| mercadorias?| da (?:nota|operacao))?|produtos?|mercadorias?|venda de)\\s*(?:de|=|:)?\\s*r?\\$?\\s*${NUM}(?!\\s*%)`));
  grab('frete', 'frete', new RegExp(`frete\\s*(?:de|=|:)?\\s*r?\\$?\\s*${NUM}(?!\\s*%)`));
  grab('seguro', 'seguro', new RegExp(`seguro\\s*(?:de|=|:)?\\s*r?\\$?\\s*${NUM}(?!\\s*%)`));
  grab('outras', 'outras despesas', new RegExp(`(?:outras despesas|despesas acessorias)\\s*(?:de|=|:)?\\s*r?\\$?\\s*${NUM}(?!\\s*%)`));
  grab('desconto', 'desconto', new RegExp(`desconto\\s*(?:de|=|:)?\\s*r?\\$?\\s*${NUM}(?!\\s*%)`));
  grab('mva', 'MVA', new RegExp(`(?:mva|iva)\\s*(?:de|=|:)?\\s*${NUM}\\s*%?`));
  grab('reducao', 'redução da base', new RegExp(`reducao(?: da| de)?(?: base)?(?: de calculo)?\\s*(?:de|=|:)?\\s*${NUM}\\s*%`));
  grab('aliquotaInter', 'alíquota interestadual', new RegExp(`(?:aliquota )?interestadual\\s*(?:de|=|:)?\\s*${NUM}\\s*%`));
  grab('ipi', 'alíquota do IPI', new RegExp(`ipi\\s*(?:de|=|:)?\\s*${NUM}\\s*%`));
  grab('aliquota', 'alíquota', new RegExp(`aliquota(?: interna)?(?: do icms)?\\s*(?:de|=|:)?\\s*${NUM}\\s*%`));
  return { inputs, informados };
}

// ---------------------------------------------------------------------------

function icmsBase(i: CalcInputs): number {
  return round2(i.valor + i.frete + i.seguro + i.outras - i.desconto);
}

const LC87_BASE: LegalRef[] = [
  { norma: 'LC 87/1996', dispositivo: 'art. 13, I', assunto: 'a base de cálculo é o valor da operação' },
  {
    norma: 'LC 87/1996',
    dispositivo: 'art. 13, § 1º, I e II',
    assunto: 'integram a base o próprio imposto, seguros, juros, demais importâncias e descontos sob condição, e o frete cobrado pelo remetente',
  },
  {
    norma: 'LC 87/1996',
    dispositivo: 'art. 13, § 2º',
    assunto: 'o IPI fica fora da base quando a operação é entre contribuintes, com produto para industrialização ou comercialização',
  },
];

function composicaoBase(i: CalcInputs): { premissas: CalcLine[]; passo: CalcStep } {
  return {
    premissas: [
      { rotulo: 'Valor dos produtos', valor: brl(i.valor), tag: 'vProd' },
      { rotulo: 'Frete cobrado do cliente', valor: brl(i.frete), tag: 'vFrete' },
      { rotulo: 'Seguro', valor: brl(i.seguro), tag: 'vSeg' },
      { rotulo: 'Outras despesas acessórias', valor: brl(i.outras), tag: 'vOutro' },
      { rotulo: 'Desconto incondicional', valor: brl(i.desconto), tag: 'vDesc' },
    ],
    passo: {
      rotulo: 'Base de cálculo do ICMS',
      formula: 'vProd + vFrete + vSeg + vOutro − vDesc',
      conta: `${brl(i.valor)} + ${brl(i.frete)} + ${brl(i.seguro)} + ${brl(i.outras)} − ${brl(i.desconto)}`,
      resultado: brl(icmsBase(i)),
      tag: 'vBC',
    },
  };
}

function exIcmsSimples(i: CalcInputs): CalcExample {
  const bc = icmsBase(i);
  const icms = round2(bc * i.aliquota / 100);
  const c = composicaoBase(i);
  return {
    topico: 'icms_simples',
    titulo: 'ICMS próprio, base simples (CST 00)',
    resumo: `A base é o valor da operação com frete, seguro e outras despesas, menos o desconto incondicional. Sobre ela aplica-se a alíquota: ${brl(bc)} × ${pct(i.aliquota)} = ${brl(icms)}.`,
    premissas: [...c.premissas, { rotulo: 'Alíquota interna do ICMS', valor: pct(i.aliquota), tag: 'pICMS' }],
    passos: [
      c.passo,
      { rotulo: 'Valor do ICMS', formula: 'vBC × pICMS', conta: `${brl(bc)} × ${pct(i.aliquota)}`, resultado: brl(icms), tag: 'vICMS' },
    ],
    resultado: [
      { rotulo: 'Base de cálculo', valor: brl(bc), tag: 'vBC' },
      { rotulo: 'ICMS', valor: brl(icms), tag: 'vICMS' },
    ],
    observacoes: [
      'O ICMS é "por dentro": a alíquota já está embutida no preço, por isso não se soma o imposto à base de novo.',
      'Venda a consumidor final ou para uso e consumo: o IPI entra na base (vBC = vProd + vIPI + vFrete + vSeg + vOutro − vDesc).',
      'Desconto condicionado (que depende de evento futuro) não reduz a base.',
    ],
    base_legal: LC87_BASE,
    valores_da_pergunta: [],
  };
}

function exIcmsReducao(i: CalcInputs): CalcExample {
  const bc = icmsBase(i);
  const bcRed = round2(bc * (1 - i.reducao / 100));
  const icms = round2(bcRed * i.aliquota / 100);
  const c = composicaoBase(i);
  return {
    topico: 'icms_reducao',
    titulo: 'ICMS com redução da base de cálculo (CST 20)',
    resumo: `Primeiro monta-se a base cheia, depois aplica-se o percentual de redução e só então a alíquota: ${brl(bc)} × (1 − ${pct(i.reducao)}) × ${pct(i.aliquota)} = ${brl(icms)}.`,
    premissas: [
      ...c.premissas,
      { rotulo: 'Percentual de redução da base', valor: pct(i.reducao), tag: 'pRedBC' },
      { rotulo: 'Alíquota interna do ICMS', valor: pct(i.aliquota), tag: 'pICMS' },
    ],
    passos: [
      { ...c.passo, rotulo: 'Base de cálculo cheia', tag: undefined },
      { rotulo: 'Base reduzida', formula: 'base cheia × (1 − pRedBC)', conta: `${brl(bc)} × (1 − ${pct(i.reducao)})`, resultado: brl(bcRed), tag: 'vBC' },
      { rotulo: 'Valor do ICMS', formula: 'vBC × pICMS', conta: `${brl(bcRed)} × ${pct(i.aliquota)}`, resultado: brl(icms), tag: 'vICMS' },
    ],
    resultado: [
      { rotulo: 'Base reduzida', valor: brl(bcRed), tag: 'vBC' },
      { rotulo: 'ICMS', valor: brl(icms), tag: 'vICMS' },
    ],
    observacoes: [
      'O percentual de redução vem do RICMS da UF para aquele produto ou operação; o do exemplo é só ilustrativo.',
      'A carga efetiva é pICMS × (1 − pRedBC). Com os números do exemplo: ' + pct(round2(i.aliquota * (1 - i.reducao / 100))) + '.',
      'Quando a UF exige, informe o código de benefício fiscal (cBenef); sem ele a SEFAZ rejeita (rejeição 930).',
    ],
    base_legal: [
      LC87_BASE[0],
      { norma: 'LC 24/1975', dispositivo: 'art. 1º', assunto: 'redução de base é benefício fiscal e depende de convênio ICMS celebrado no CONFAZ' },
    ],
    valores_da_pergunta: [],
  };
}

function exIcmsSt(i: CalcInputs): CalcExample {
  const bcProprio = icmsBase(i);
  const icmsProprio = round2(bcProprio * i.aliquota / 100);
  const vIpi = round2(i.valor * i.ipi / 100);
  const baseSemMva = round2(i.valor + vIpi + i.frete + i.seguro + i.outras - i.desconto);
  const bcSt = round2(baseSemMva * (1 + i.mva / 100));
  const icmsStBruto = round2(bcSt * i.aliquota / 100);
  const icmsSt = round2(Math.max(0, icmsStBruto - icmsProprio));
  const c = composicaoBase(i);
  return {
    topico: 'icms_st',
    titulo: 'ICMS por substituição tributária (operação interna)',
    resumo: `A base da ST soma o IPI e aplica a MVA; o ICMS-ST é o imposto sobre essa base menos o ICMS próprio: ${brl(bcSt)} × ${pct(i.aliquota)} − ${brl(icmsProprio)} = ${brl(icmsSt)}.`,
    premissas: [
      ...c.premissas,
      { rotulo: 'Alíquota do IPI', valor: pct(i.ipi), tag: 'pIPI' },
      { rotulo: 'MVA', valor: pct(i.mva), tag: 'pMVAST' },
      { rotulo: 'Alíquota interna do ICMS', valor: pct(i.aliquota), tag: 'pICMSST' },
    ],
    passos: [
      { ...c.passo, rotulo: 'Base do ICMS próprio' },
      { rotulo: 'ICMS próprio', formula: 'vBC × pICMS', conta: `${brl(bcProprio)} × ${pct(i.aliquota)}`, resultado: brl(icmsProprio), tag: 'vICMS' },
      { rotulo: 'IPI', formula: 'vProd × pIPI', conta: `${brl(i.valor)} × ${pct(i.ipi)}`, resultado: brl(vIpi), tag: 'vIPI' },
      {
        rotulo: 'Base da ST',
        formula: '(vProd + vIPI + vFrete + vSeg + vOutro − vDesc) × (1 + MVA)',
        conta: `${brl(baseSemMva)} × (1 + ${pct(i.mva)})`,
        resultado: brl(bcSt),
        tag: 'vBCST',
      },
      {
        rotulo: 'ICMS-ST',
        formula: 'vBCST × pICMSST − vICMS',
        conta: `${brl(bcSt)} × ${pct(i.aliquota)} − ${brl(icmsProprio)} = ${brl(icmsStBruto)} − ${brl(icmsProprio)}`,
        resultado: brl(icmsSt),
        tag: 'vICMSST',
      },
    ],
    resultado: [
      { rotulo: 'ICMS próprio', valor: brl(icmsProprio), tag: 'vICMS' },
      { rotulo: 'Base da ST', valor: brl(bcSt), tag: 'vBCST' },
      { rotulo: 'ICMS-ST', valor: brl(icmsSt), tag: 'vICMSST' },
    ],
    observacoes: [
      'A MVA do exemplo é ilustrativa: a de cada produto está no protocolo ou convênio do segmento e no RICMS da UF de destino.',
      'Em operação interestadual a MVA é ajustada: MVA ajustada = [(1 + MVA original) × (1 − alíquota interestadual) ÷ (1 − alíquota interna)] − 1, e o ICMS próprio usa a alíquota interestadual.',
      'Se a UF fixa pauta (preço médio) em vez de MVA, a base da ST é a pauta.',
    ],
    base_legal: [
      { norma: 'LC 87/1996', dispositivo: 'art. 8º, II', assunto: 'base da ST nas operações subsequentes: valor da operação, encargos transferidos e margem de valor agregado' },
      { norma: 'LC 87/1996', dispositivo: 'art. 13, § 1º', assunto: 'composição da base do ICMS próprio' },
      { norma: 'Convênio ICMS 142/2018', dispositivo: '', assunto: 'regras gerais da ST entre UFs, incluindo a MVA ajustada' },
    ],
    valores_da_pergunta: [],
  };
}

function exDifal(i: CalcInputs): CalcExample {
  const bc = icmsBase(i);
  const icmsOrigem = round2(bc * i.aliquotaInter / 100);
  const difalUnica = round2(bc * (i.aliquota - i.aliquotaInter) / 100);
  const bcDupla = round2((bc - icmsOrigem) / (1 - i.aliquota / 100));
  const icmsDestinoDupla = round2(bcDupla * i.aliquota / 100);
  const difalDupla = round2(icmsDestinoDupla - icmsOrigem);
  const c = composicaoBase(i);
  return {
    topico: 'difal',
    titulo: 'DIFAL na venda a consumidor final de outra UF',
    resumo: `O DIFAL é a diferença entre a alíquota interna do destino e a interestadual. Há duas formas de calcular, e a UF de destino define qual vale: base única (${brl(difalUnica)}) ou base dupla (${brl(difalDupla)}).`,
    premissas: [
      ...c.premissas,
      { rotulo: 'Alíquota interestadual', valor: pct(i.aliquotaInter), tag: 'pICMSInter' },
      { rotulo: 'Alíquota interna da UF de destino', valor: pct(i.aliquota), tag: 'pICMSUFDest' },
    ],
    passos: [
      c.passo,
      { rotulo: 'ICMS da origem', formula: 'vBC × alíquota interestadual', conta: `${brl(bc)} × ${pct(i.aliquotaInter)}`, resultado: brl(icmsOrigem), tag: 'vICMS' },
      {
        rotulo: 'DIFAL, base única',
        formula: 'vBC × (alíquota interna − interestadual)',
        conta: `${brl(bc)} × (${pct(i.aliquota)} − ${pct(i.aliquotaInter)})`,
        resultado: brl(difalUnica),
        tag: 'vICMSUFDest',
      },
      {
        rotulo: 'Base do destino, base dupla',
        formula: '(vBC − ICMS da origem) ÷ (1 − alíquota interna)',
        conta: `(${brl(bc)} − ${brl(icmsOrigem)}) ÷ (1 − ${pct(i.aliquota)})`,
        resultado: brl(bcDupla),
        tag: 'vBCUFDest',
      },
      {
        rotulo: 'DIFAL, base dupla',
        formula: 'base do destino × alíquota interna − ICMS da origem',
        conta: `${brl(bcDupla)} × ${pct(i.aliquota)} − ${brl(icmsOrigem)}`,
        resultado: brl(difalDupla),
        tag: 'vICMSUFDest',
      },
    ],
    resultado: [
      { rotulo: 'DIFAL, base única', valor: brl(difalUnica), tag: 'vICMSUFDest' },
      { rotulo: 'DIFAL, base dupla', valor: brl(difalDupla), tag: 'vICMSUFDest' },
    ],
    observacoes: [
      'Qual das duas bases usar é definido pela legislação da UF de destino; confira o RICMS dela antes de emitir.',
      'Se a UF de destino cobra FCP, ele é calculado à parte sobre a base do destino (vFCPUFDest).',
      'Na NF-e, os valores vão no grupo ICMSUFDest do item.',
    ],
    base_legal: [
      { norma: 'Constituição Federal', dispositivo: 'art. 155, § 2º, VII e VIII', assunto: 'DIFAL nas operações com consumidor final de outra UF (redação da EC 87/2015)' },
      { norma: 'LC 190/2022', dispositivo: '', assunto: 'alterou a LC 87/1996 para regulamentar a cobrança do DIFAL' },
    ],
    valores_da_pergunta: [],
  };
}

function exIpi(i: CalcInputs): CalcExample {
  const bc = round2(i.valor + i.frete + i.seguro + i.outras - i.desconto);
  const vIpi = round2(bc * i.ipi / 100);
  return {
    topico: 'ipi',
    titulo: 'IPI na saída do estabelecimento industrial',
    resumo: `A base é o valor total da operação, com frete e demais encargos cobrados do comprador: ${brl(bc)} × ${pct(i.ipi)} = ${brl(vIpi)}.`,
    premissas: [
      { rotulo: 'Valor dos produtos', valor: brl(i.valor), tag: 'vProd' },
      { rotulo: 'Frete cobrado do cliente', valor: brl(i.frete), tag: 'vFrete' },
      { rotulo: 'Seguro', valor: brl(i.seguro), tag: 'vSeg' },
      { rotulo: 'Outras despesas acessórias', valor: brl(i.outras), tag: 'vOutro' },
      { rotulo: 'Desconto incondicional', valor: brl(i.desconto), tag: 'vDesc' },
      { rotulo: 'Alíquota do IPI (TIPI)', valor: pct(i.ipi), tag: 'pIPI' },
    ],
    passos: [
      {
        rotulo: 'Base de cálculo do IPI',
        formula: 'vProd + vFrete + vSeg + vOutro − vDesc',
        conta: `${brl(i.valor)} + ${brl(i.frete)} + ${brl(i.seguro)} + ${brl(i.outras)} − ${brl(i.desconto)}`,
        resultado: brl(bc),
        tag: 'vBC',
      },
      { rotulo: 'Valor do IPI', formula: 'vBC × pIPI', conta: `${brl(bc)} × ${pct(i.ipi)}`, resultado: brl(vIpi), tag: 'vIPI' },
    ],
    resultado: [
      { rotulo: 'Base de cálculo', valor: brl(bc), tag: 'vBC' },
      { rotulo: 'IPI', valor: brl(vIpi), tag: 'vIPI' },
    ],
    observacoes: [
      'O IPI é calculado "por fora": soma-se ao preço, ao contrário do ICMS.',
      'A alíquota vem da TIPI, pelo NCM do produto.',
    ],
    base_legal: [
      { norma: 'CTN (Lei 5.172/1966)', dispositivo: 'art. 47, II', assunto: 'base do IPI é o valor da operação de saída' },
      { norma: 'Decreto 7.212/2010 (RIPI)', dispositivo: 'art. 190', assunto: 'valor tributável, incluindo frete e demais encargos' },
    ],
    valores_da_pergunta: [],
  };
}

function exPisCofins(i: CalcInputs): CalcExample {
  const receita = round2(i.valor - i.desconto);
  const icms = round2(receita * i.aliquota / 100);
  const bc = round2(receita - icms);
  const vPis = round2(bc * i.pis / 100);
  const vCofins = round2(bc * i.cofins / 100);
  return {
    topico: 'pis_cofins',
    titulo: 'PIS e COFINS no regime não cumulativo',
    resumo: `A base é a receita da venda sem o ICMS destacado: ${brl(bc)}. Sobre ela, PIS de ${pct(i.pis)} (${brl(vPis)}) e COFINS de ${pct(i.cofins)} (${brl(vCofins)}).`,
    premissas: [
      { rotulo: 'Valor dos produtos', valor: brl(i.valor), tag: 'vProd' },
      { rotulo: 'Desconto incondicional', valor: brl(i.desconto), tag: 'vDesc' },
      { rotulo: 'Alíquota do ICMS destacado', valor: pct(i.aliquota), tag: 'pICMS' },
      { rotulo: 'Alíquota do PIS', valor: pct(i.pis), tag: 'pPIS' },
      { rotulo: 'Alíquota da COFINS', valor: pct(i.cofins), tag: 'pCOFINS' },
    ],
    passos: [
      { rotulo: 'Receita da venda', formula: 'vProd − vDesc', conta: `${brl(i.valor)} − ${brl(i.desconto)}`, resultado: brl(receita) },
      { rotulo: 'ICMS destacado', formula: 'receita × pICMS', conta: `${brl(receita)} × ${pct(i.aliquota)}`, resultado: brl(icms), tag: 'vICMS' },
      { rotulo: 'Base do PIS e da COFINS', formula: 'receita − ICMS destacado', conta: `${brl(receita)} − ${brl(icms)}`, resultado: brl(bc), tag: 'vBC' },
      { rotulo: 'PIS', formula: 'vBC × pPIS', conta: `${brl(bc)} × ${pct(i.pis)}`, resultado: brl(vPis), tag: 'vPIS' },
      { rotulo: 'COFINS', formula: 'vBC × pCOFINS', conta: `${brl(bc)} × ${pct(i.cofins)}`, resultado: brl(vCofins), tag: 'vCOFINS' },
    ],
    resultado: [
      { rotulo: 'Base', valor: brl(bc), tag: 'vBC' },
      { rotulo: 'PIS', valor: brl(vPis), tag: 'vPIS' },
      { rotulo: 'COFINS', valor: brl(vCofins), tag: 'vCOFINS' },
    ],
    observacoes: [
      'Premissa do exemplo: empresa no lucro real (não cumulativo) e frete não cobrado em separado do cliente.',
      'No lucro presumido (cumulativo) as alíquotas são 0,65% e 3%.',
    ],
    base_legal: [
      { norma: 'Lei 10.637/2002', dispositivo: 'arts. 1º e 2º', assunto: 'PIS não cumulativo: base na receita e alíquota de 1,65%' },
      { norma: 'Lei 10.833/2003', dispositivo: 'arts. 1º e 2º', assunto: 'COFINS não cumulativa: base na receita e alíquota de 7,6%' },
      { norma: 'STF, RE 574.706 (Tema 69)', dispositivo: '', assunto: 'o ICMS destacado não compõe a base do PIS e da COFINS' },
    ],
    valores_da_pergunta: [],
  };
}

function exIbsCbs(i: CalcInputs): CalcExample {
  const bc = round2(i.valor);
  const vCbs = round2(bc * i.cbs / 100);
  const vIbs = round2(bc * i.ibs / 100);
  return {
    topico: 'ibs_cbs',
    titulo: 'IBS e CBS no ano de teste (2026)',
    resumo: `Em 2026, a CBS é ${pct(i.cbs)} e o IBS da UF é ${pct(i.ibs)} sobre a base informada no grupo do IBS e da CBS: ${brl(bc)} × ${pct(i.cbs)} = ${brl(vCbs)} e ${brl(bc)} × ${pct(i.ibs)} = ${brl(vIbs)}.`,
    premissas: [
      { rotulo: 'Base de cálculo do IBS e da CBS (informada)', valor: brl(bc), tag: 'vBC' },
      { rotulo: 'Alíquota da CBS em 2026', valor: pct(i.cbs), tag: 'pCBS' },
      { rotulo: 'Alíquota do IBS da UF em 2026', valor: pct(i.ibs), tag: 'pIBSUF' },
    ],
    passos: [
      { rotulo: 'CBS', formula: 'vBC × pCBS', conta: `${brl(bc)} × ${pct(i.cbs)}`, resultado: brl(vCbs), tag: 'vCBS' },
      { rotulo: 'IBS da UF', formula: 'vBC × pIBSUF', conta: `${brl(bc)} × ${pct(i.ibs)}`, resultado: brl(vIbs), tag: 'vIBSUF' },
    ],
    resultado: [
      { rotulo: 'CBS', valor: brl(vCbs), tag: 'vCBS' },
      { rotulo: 'IBS da UF', valor: brl(vIbs), tag: 'vIBSUF' },
    ],
    observacoes: [
      'O exemplo parte de uma base já informada: a NT 2025.002 não traz regra de validação para a composição do vBC do grupo IBSCBS. Confira a composição na LC 214/2025.',
      'Se o cClassTrib indicar tributação regular ou redução de alíquota, a alíquota efetiva muda (rejeição 1037 quando a CBS não bate).',
    ],
    base_legal: [
      { norma: 'LC 214/2025', dispositivo: 'art. 346', assunto: 'alíquotas de teste de 2026: CBS de 0,9% e IBS de 0,1%' },
      { norma: 'NT 2025.002', dispositivo: 'regras UB56-10 e seguintes', assunto: 'validação da alíquota da CBS e do IBS na NF-e e NFC-e' },
    ],
    valores_da_pergunta: [],
  };
}

const BUILDERS: Record<CalcTopic, (i: CalcInputs) => CalcExample> = {
  icms_simples: exIcmsSimples,
  icms_reducao: exIcmsReducao,
  icms_st: exIcmsSt,
  difal: exDifal,
  ipi: exIpi,
  pis_cofins: exPisCofins,
  ibs_cbs: exIbsCbs,
};

export function buildCalcExample(question: string): CalcExample | null {
  const topic = detectCalcTopic(question);
  if (!topic) return null;
  const { inputs, informados } = parseCalcInputs(question);
  if (topic === 'difal' && !informados.includes('alíquota interestadual') && inputs.aliquotaInter >= inputs.aliquota) {
    inputs.aliquotaInter = DEFAULTS.aliquotaInter;
  }
  const ex = BUILDERS[topic](inputs);
  ex.valores_da_pergunta = informados;
  return ex;
}
