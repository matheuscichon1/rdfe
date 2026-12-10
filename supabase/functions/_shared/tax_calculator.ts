import { EsferaTipo } from './normative_parser.ts';

export type FormulaTipo =
  | 'simples'
  | 'por_dentro'
  | 'substituicao_tributaria'
  | 'diferimento_parcial';

export interface TaxCalculationInput {
  valorOperacao: number;
  aliquota: number;
  aliquotaFcp?: number;
  reducaoBc?: number;
  tipoFormula: FormulaTipo;
  mva?: number;
  icmsProprio?: number;
  percentualDiferimento?: number;
}

export function calculateExpectedTax(input: TaxCalculationInput): number {
  const fcp = input.aliquotaFcp || 0;
  const reducao = input.reducaoBc || 0;
  const baseReduzida = input.valorOperacao * (1 - reducao / 100);
  const aliqTotal = input.aliquota + fcp;

  let result = 0;
  switch (input.tipoFormula) {
    case 'por_dentro': {
      const denom = 1 - aliqTotal / 100;
      const basePorDentro = denom > 0 ? baseReduzida / denom : baseReduzida;
      result = basePorDentro * (aliqTotal / 100);
      break;
    }
    case 'substituicao_tributaria': {
      const mva = input.mva || 0;
      const baseSt = baseReduzida * (1 + mva / 100);
      const icmsProprio = input.icmsProprio ?? 0;
      result = Math.max(0, baseSt * (aliqTotal / 100) - icmsProprio);
      break;
    }
    case 'diferimento_parcial': {
      const dif = input.percentualDiferimento || 0;
      result = baseReduzida * (aliqTotal / 100) * (1 - dif / 100);
      break;
    }
    case 'simples':
    default:
      result = baseReduzida * (aliqTotal / 100);
      break;
  }

  return Number(result.toFixed(2));
}

export interface ExtractedTaxParameter {
  tributo: string;
  esfera: EsferaTipo;
  uf: string | null;
  ncm: string | null;
  cest: string | null;
  codigo_servico_lc116: string | null;
  aliquota_interna: number | null;
  aliquota_fcp: number;
  reducao_bc: number;
  vigencia_inicio: string;
  source_id: string;
  trecho_citado: string;
  status: 'pending_review';
}

/**
 * Extracts NCM / CEST / LC116 + alíquota / FCP / redução BC tables from raw normative text.
 * Always emits status = 'pending_review' so no tax rate is applied without human review.
 */
export function extractTaxTablesFromText(params: {
  sourceId: string;
  text: string;
  esfera: EsferaTipo;
  uf: string | null;
  vigenciaInicio?: string;
}): ExtractedTaxParameter[] {
  const results: ExtractedTaxParameter[] = [];
  const lines = String(params.text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const vigencia = params.vigenciaInicio || new Date().toISOString().slice(0, 10);

  for (const line of lines) {
    const ncmMatch = line.match(/\b(\d{4}\.\d{2}\.\d{2}|\d{8})\b/);
    const lc116Match = line.match(/\b(\d{1,2}\.\d{2})\b/);
    const aliqMatch = line.match(/(?:al[íi]quota|icms|iss)\s*[:\-]?\s*(\d{1,2}(?:[.,]\d{1,2})?)\s*%/i);
    const fcpMatch = line.match(/fcp\s*[:\-]?\s*(\d{1,2}(?:[.,]\d{1,2})?)\s*%/i);
    const redMatch = line.match(/redu[çc][ãa]o(?:\s*de\s*bc)?\s*[:\-]?\s*(\d{1,2}(?:[.,]\d{1,2})?)\s*%/i);

    if ((ncmMatch || lc116Match) && aliqMatch) {
      const ncm = ncmMatch ? ncmMatch[1].replace(/\./g, '') : null;
      const aliq = Number(aliqMatch[1].replace(',', '.'));
      const fcp = fcpMatch ? Number(fcpMatch[1].replace(',', '.')) : 0;
      const red = redMatch ? Number(redMatch[1].replace(',', '.')) : 0;

      results.push({
        tributo: lc116Match && !ncmMatch ? 'ISS' : 'ICMS',
        esfera: params.esfera,
        uf: params.uf,
        ncm,
        cest: null,
        codigo_servico_lc116: lc116Match && !ncmMatch ? lc116Match[1] : null,
        aliquota_interna: aliq,
        aliquota_fcp: fcp,
        reducao_bc: red,
        vigencia_inicio: vigencia,
        source_id: params.sourceId,
        trecho_citado: line.slice(0, 500),
        status: 'pending_review',
      });
    }
  }

  return results;
}
