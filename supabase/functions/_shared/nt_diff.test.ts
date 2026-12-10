import { assertEquals } from 'jsr:@std/assert@1';
import { compararVersao, diffRegras, escolherAnterior, type RegraNt } from './nt_diff.ts';

const r = (codigo: string, regra: string, descricao: string, doc = 'nfe'): RegraNt => ({
  doc_type: doc, codigo_rejeicao: codigo, regra_validacao: regra, mensagem_oficial: `Rejeição ${codigo}`, descricao_regra: descricao, aplicacao: 'Obrig.',
});

Deno.test('compararVersao: número e sufixo', () => {
  assertEquals(compararVersao('1.02b', '1.02') > 0, true);
  assertEquals(compararVersao('1.10', '1.9') > 0, true);
  assertEquals(compararVersao('1.00', '1.00'), 0);
});

Deno.test('escolherAnterior: mesmo número, documento em comum, maior versão menor', () => {
  const atual = { id: 'c', codigo_documento: 'NT 2026.001', versao_documento: '1.02b', doc_types: ['nfe', 'nfce'] };
  const cands = [
    { id: 'mdfe', codigo_documento: 'NT 2026.001', versao_documento: '1.00', doc_types: ['mdfe'] },
    { id: 'a', codigo_documento: 'NT 2026.001', versao_documento: '1.01', doc_types: ['nfe'] },
    { id: 'b', codigo_documento: 'NT 2026.001', versao_documento: '1.02', doc_types: ['nfe', 'nfce'] },
    { id: 'futura', codigo_documento: 'NT 2026.001', versao_documento: '1.03', doc_types: ['nfe'] },
    atual,
  ];
  assertEquals(escolherAnterior(atual, cands)?.id, 'b');
  assertEquals(escolherAnterior({ ...atual, doc_types: ['cte'] }, cands), null);
});

Deno.test('diffRegras: inclui, remove, altera e ignora espaços', () => {
  const antes = [r('1037', 'UB56-10', 'pCBS deve ser 0,9%'), r('1023', 'UB14-10', 'cClassTrib existe'), r('500', 'X-1', 'antiga')];
  const depois = [r('1037', 'UB56-10', 'pCBS deve ser 0,9% ou 0,05% em homologação'), r('1023', 'UB14-10', 'cClassTrib  existe'), r('1115', 'UB12-10', 'nova')];
  const d = diffRegras(antes, depois);
  assertEquals(d.incluidas.map((x) => x.codigo_rejeicao), ['1115']);
  assertEquals(d.removidas.map((x) => x.codigo_rejeicao), ['500']);
  assertEquals(d.alteradas.map((x) => [x.depois.codigo_rejeicao, x.campos]), [['1037', ['descricao_regra']]]);
  assertEquals(d.iguais, 1);
});

Deno.test('diffRegras: regras repetidas (mesmo código e regra) não viram alteração falsa', () => {
  const antes = [r('575', 'E16-10', 'campo A'), r('575', 'E16-10', 'campo B'), r('575', 'E16-10', 'campo C')];
  const depois = [r('575', 'E16-10', 'campo C'), r('575', 'E16-10', 'campo A'), r('575', 'E16-10', 'campo B')];
  const d = diffRegras(antes, depois);
  assertEquals([d.incluidas.length, d.removidas.length, d.alteradas.length, d.iguais], [0, 0, 0, 3]);
  const d2 = diffRegras(antes, [r('575', 'E16-10', 'campo A'), r('575', 'E16-10', 'campo B'), r('575', 'E16-10', 'campo C2')]);
  assertEquals([d2.alteradas.length, d2.alteradas[0].antes.descricao_regra, d2.alteradas[0].depois.descricao_regra], [1, 'campo C', 'campo C2']);
});
