import { ehReforma, ehFonteReforma, avisoDeVigencia } from "./ask.ts";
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

Deno.test('ehReforma reconhece perguntas de IBS/CBS e cClassTrib', () => {
  assertEquals(ehReforma('Rejeição 313: Classificação Tributária incompatível com o CST (cClassTrib)'), true);
  assertEquals(ehReforma('vIBSUF difere do calculado'), true);
  assertEquals(ehReforma('Total de CBS difere da soma dos itens'), true);
  assertEquals(ehReforma('Rejeição 539: Duplicidade de NF-e'), false);
});

Deno.test('fontes da reforma sobem na lista quando a pergunta é da reforma', () => {
  const base = { pagina: 1, trecho: '', termos_encontrados: 2, termos_total: 2, versao_documento: null, tipo_fonte: null, doc_types: ['nfe'], data_publicacao: null };
  const rows = [
    { ...base, passage_id: 1, source_id: 'a', texto: 'manual geral', score: 1, titulo: 'MOC 7.0', codigo_documento: 'MOC' },
    { ...base, passage_id: 2, source_id: 'b', texto: 'cClassTrib', score: 0.8, titulo: 'NT 2025.002-RTC', codigo_documento: 'NT 2025.002' },
  ] as PassageRow[];
  assertEquals(filterRelevantPassages(rows, 2, [], ehFonteReforma)[0].source_id, 'b');
  assertEquals(filterRelevantPassages(rows, 2)[0].source_id, 'a');
});

Deno.test('avisoDeVigencia lê a data de produção e a implementação futura', () => {
  const hoje = new Date(2026, 11, 16);
  assertEquals(avisoDeVigencia('Implantação em produção em 01/03/2027.', hoje)?.includes('01/03/2027'), true);
  assertEquals(avisoDeVigencia('Implantação em produção em 01/03/2026.', hoje), null);
  assertEquals(avisoDeVigencia('Nota: Implementação Futura.', hoje)?.includes('futura'), true);
  assertEquals(avisoDeVigencia('regra comum', hoje), null);
});
