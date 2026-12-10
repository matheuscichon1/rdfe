import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  calculateExpectedTax,
  extractTaxTablesFromText,
} from './tax_calculator.ts';

Deno.test('calculateExpectedTax computes simples with FCP and reducao BC', () => {
  // Base 1000, reducao 20% -> 800. Aliq 18% + FCP 2% = 20%. 800 * 0.20 = 160
  const val = calculateExpectedTax({
    valorOperacao: 1000,
    aliquota: 18,
    aliquotaFcp: 2,
    reducaoBc: 20,
    tipoFormula: 'simples',
  });
  assertEquals(val, 160);
});

Deno.test('calculateExpectedTax computes substituicao_tributaria', () => {
  // Base 1000, MVA 40% -> 1400 * 18% = 252 - ICMS proprio 120 = 132
  const val = calculateExpectedTax({
    valorOperacao: 1000,
    aliquota: 18,
    mva: 40,
    icmsProprio: 120,
    tipoFormula: 'substituicao_tributaria',
  });
  assertEquals(val, 132);
});

Deno.test('calculateExpectedTax computes por_dentro grossing-up', () => {
  // Base 1000 (sem redução). Aliq 18% + FCP 2% = 20%.
  // Base "por dentro" = 1000 / (1 - 0.20) = 1250. Imposto = 1250 * 0.20 = 250
  const val = calculateExpectedTax({
    valorOperacao: 1000,
    aliquota: 18,
    aliquotaFcp: 2,
    tipoFormula: 'por_dentro',
  });
  assertEquals(val, 250);
});

Deno.test('calculateExpectedTax computes diferimento_parcial', () => {
  // Base 1000, aliq 18%, imposto bruto 180, diferimento de 30% -> 180 * 0.70 = 126
  const val = calculateExpectedTax({
    valorOperacao: 1000,
    aliquota: 18,
    percentualDiferimento: 30,
    tipoFormula: 'diferimento_parcial',
  });
  assertEquals(val, 126);
});

Deno.test('calculateExpectedTax rejects an out-of-range percentage parameter (regression: cadastro de 150% ao invés de 15%)', () => {
  let threw = false;
  try {
    calculateExpectedTax({
      valorOperacao: 1000,
      aliquota: 18,
      reducaoBc: 150, // reviewer typo: should have been 15
      tipoFormula: 'simples',
    });
  } catch (_) {
    threw = true;
  }
  assertEquals(threw, true);
});

Deno.test('calculateExpectedTax rejects por_dentro when aliquota + FCP >= 100% (no finite grossing-up solution)', () => {
  let threw = false;
  try {
    calculateExpectedTax({
      valorOperacao: 1000,
      aliquota: 90,
      aliquotaFcp: 15,
      tipoFormula: 'por_dentro',
    });
  } catch (_) {
    threw = true;
  }
  assertEquals(threw, true);
});

Deno.test('extractTaxTablesFromText extracts NCM + aliquota as pending_review', () => {
  const rows = extractTaxTablesFromText({
    sourceId: '00000000-0000-0000-0000-000000000001',
    text: 'NCM 2203.00.00 - Alíquota 18% - FCP 2% - Redução BC 10%',
    esfera: 'Estadual',
    uf: 'SP',
    vigenciaInicio: '2026-01-01',
  });
  assertEquals(rows.length, 1);
  assertEquals(rows[0].ncm, '22030000');
  assertEquals(rows[0].aliquota_interna, 18);
  assertEquals(rows[0].aliquota_fcp, 2);
  assertEquals(rows[0].reducao_bc, 10);
  assertEquals(rows[0].status, 'pending_review');
});
