import {
  assertEquals,
  assertMatch,
} from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  classifyNormativeMetadata,
  computeConfidenceScore,
  detectRevocationLanguage,
  extractNormativeRules,
} from './normative_parser.ts';

Deno.test('classifyNormativeMetadata detects Estadual RICMS-SP', () => {
  const res = classifyNormativeMetadata(
    'RICMS-SP Art. 112',
    'Regulamento do ICMS de São Paulo sobre cBenef',
  );
  assertEquals(res.esfera, 'Estadual');
  assertEquals(res.fonteTipo, 'RICMS');
  assertEquals(res.uf, 'SP');
});

Deno.test('classifyNormativeMetadata detects Municipal ISSQN', () => {
  const res = classifyNormativeMetadata(
    'DOM Curitiba',
    'Prefeitura altera regra de ISSQN conforme LC 116',
  );
  assertEquals(res.esfera, 'Municipal');
  assertEquals(res.fonteTipo, 'Diários Oficiais');
});

Deno.test('computeConfidenceScore rewards native PDF, .gov.br, and article regex', () => {
  const high = computeConfidenceScore({
    isNativeText: true,
    text: 'Art. 112 do RICMS-SP estabelece o preenchimento do cBenef. '.repeat(6),
    url: 'https://legislacao.fazenda.sp.gov.br/ricms.pdf',
  });
  const low = computeConfidenceScore({
    isNativeText: false,
    text: 'texto curto',
    url: 'https://example.com/doc.pdf',
  });
  assertEquals(high, 1);
  assertEquals(low, 0.35);
});

Deno.test('detectRevocationLanguage identifies explicit revocation', () => {
  const rev = detectRevocationLanguage(
    'Art. 5º Fica revogado o Decreto nº 12.345/2023 a partir de 01/01/2027.',
  );
  assertEquals(rev.revokes, true);
  assertMatch(rev.referenceHint || '', /revogado/i);
});

Deno.test('extractNormativeRules maps cBenef to tabela2 and pending_review', () => {
  const rules = extractNormativeRules({
    sourceId: '00000000-0000-0000-0000-000000000001',
    title: 'RICMS-SP',
    rawText: 'Rejeição 930: Código de Benefício Fiscal (cBenef) obrigatório.',
    confidenceScore: 0.92,
  });
  assertEquals(rules.length, 1);
  assertEquals(rules[0].screen_key, 'tabela2');
  assertEquals(rules[0].field_label, 'Código de Benefício Fiscal');
  assertEquals(rules[0].status, 'pending_review');
  assertEquals(rules[0].confidence_score, 0.92);
});
