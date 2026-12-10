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

/**
 * Validates that a percentage-like tax parameter is within a sane [0, 100]
 * range. Without this, a cadastro error (e.g. a reviewer typing 150 instead
 * of 15 for reducao_bc) silently produces a negative base and a negative
 * "valor esperado" that gets compared against a positive informed value —
 * always flagging a divergence with a nonsensical diagnosis message, with no
 * indication that the stored parameter itself is the problem.
 */
function assertPercentualValido(valor: number, nome: string): void {
  if (!Number.isFinite(valor) || valor < 0 || valor > 100) {
    throw new Error(
      `Parâmetro fiscal inválido: "${nome}" deve estar entre 0 e 100 (recebido: ${valor}).`,
    );
  }
}

export function calculateExpectedTax(input: TaxCalculationInput): number {
  const fcp = input.aliquotaFcp || 0;
  const reducao = input.reducaoBc || 0;
  const mva = input.mva || 0;
  const percentualDiferimento = input.percentualDiferimento || 0;

  assertPercentualValido(input.aliquota, 'aliquota');
  assertPercentualValido(fcp, 'aliquota_fcp');
  assertPercentualValido(reducao, 'reducao_bc');
  if (mva < 0) throw new Error(`Parâmetro fiscal inválido: "mva" não pode ser negativo (recebido: ${mva}).`);
  assertPercentualValido(percentualDiferimento, 'percentual_diferimento');

  const baseReduzida = input.valorOperacao * (1 - reducao / 100);
  const aliqTotal = input.aliquota + fcp;
  // aliqTotal can validly exceed 100 (e.g. alíquota 20% + FCP 2% + outras
  // somas), but a "por dentro" grossing-up with aliqTotal >= 100 has no
  // finite solution (denominator <= 0); guard against that case explicitly
  // instead of silently falling back to the non-grossed-up base.
  if (input.tipoFormula === 'por_dentro' && aliqTotal >= 100) {
    throw new Error(
      `Cálculo "por dentro" inválido: soma de alíquota + FCP (${aliqTotal}%) deve ser menor que 100%.`,
    );
  }

  let result = 0;
  switch (input.tipoFormula) {
    case 'por_dentro': {
      const denom = 1 - aliqTotal / 100;
      const basePorDentro = baseReduzida / denom;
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
    // "de" is optional: real texts use both "Redução de BC 10%" and the more
    // common abbreviated "Redução BC 10%" — the latter wasn't matched before
    // (missing "de"), so reducao_bc silently fell back to 0 instead of the
    // actual percentage.
    const redMatch = line.match(/redu[çc][ãa]o(?:\s*(?:de\s*)?bc)?\s*[:\-]?\s*(\d{1,2}(?:[.,]\d{1,2})?)\s*%/i);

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
