import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { coverageLevel, extractRejectionCodes, filterRelevantPassages, PassageRow } from './ask.ts';

Deno.test('extractRejectionCodes: rotulados, início de linha e número sozinho', () => {
  assertEquals(extractRejectionCodes('Rejeição 1037: Alíquota da CBS inválida'), ['1037']);
  assertEquals(extractRejectionCodes('cStat=806 xMotivo=...'), ['806']);
  assertEquals(extractRejectionCodes('1130 - Devolução sem referência'), ['1130']);
  assertEquals(extractRejectionCodes('931'), ['931']);
  assertEquals(extractRejectionCodes('o que é a rej. 531?'), ['531']);
});

Deno.test('extractRejectionCodes: CFOP, NCM e anos não viram código', () => {
  assertEquals(extractRejectionCodes('CFOP 5102 com NCM 22030000'), []);
  assertEquals(extractRejectionCodes('quando a NT 2025.002 passa a valer?'), []);
});

function row(score: number, hits: number, total: number): PassageRow {
  return {
    passage_id: score, source_id: 's', pagina: 1, trecho: '', texto: '', score,
    termos_encontrados: hits, termos_total: total, titulo: '', codigo_documento: null,
    versao_documento: null, tipo_fonte: null, doc_types: null, data_publicacao: null, tem_arquivo: false,
  };
}

Deno.test('filterRelevantPassages: corta cobertura baixa e score distante do topo', () => {
  const out = filterRelevantPassages([row(10, 4, 5), row(8, 3, 5), row(7, 1, 5), row(2, 4, 5)]);
  assertEquals(out.map((r) => r.score), [10, 8]);
});

Deno.test('filterRelevantPassages: pergunta curta aceita um termo', () => {
  assertEquals(filterRelevantPassages([row(5, 1, 2)]).length, 1);
  assertEquals(filterRelevantPassages([]).length, 0);
});

Deno.test('coverageLevel', () => {
  assertEquals(coverageLevel(1, 0), 'regra_oficial');
  assertEquals(coverageLevel(0, 3), 'trechos');
  assertEquals(coverageLevel(0, 0), 'nada');
});

Deno.test('filterRelevantPassages: trecho que cita o código vem primeiro', () => {
  const cita = { ...row(3, 2, 5), texto: 'Obrig. 1037 Rejeição: Alíquota da CBS inválida' };
  const out = filterRelevantPassages([row(10, 5, 5), row(9, 5, 5), cita], 6, ['1037']);
  assertEquals(out[0].texto.includes('1037'), true);
  assertEquals(out.length, 3);
  // 10370 não é o código 1037
  const falso = { ...row(1, 1, 5), texto: 'valor 10370' };
  assertEquals(filterRelevantPassages([row(10, 5, 5), falso], 6, ['1037']).length, 1);
});

Deno.test('extractRejectionCodes: códigos E1234 da NFS-e Nacional', () => {
  assertEquals(extractRejectionCodes('E0008 - A data de emissão da DPS não pode ser posterior'), ['E0008']);
  assertEquals(extractRejectionCodes('Código: e1235. Mensagem: ...'), ['E1235']);
  // ID de campo do leiaute (E02) não é código de erro.
  assertEquals(extractRejectionCodes('Campo E02 inválido'), []);
});
