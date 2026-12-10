import { assertEquals } from 'jsr:@std/assert@1';
import { extractVigencias, montarCalendario } from './vigencias.ts';

Deno.test('extrai produção e homologação', () => {
  assertEquals(extractVigencias('Observação: Implantação em Produção em 14/12/2026'), [{ ambiente: 'produção', data: '2026-12-14' }]);
  assertEquals(extractVigencias('Observação 1: Implementação em Homologação em 29/03/2027. Produção em 03/05/2027.'), [
    { ambiente: 'homologação', data: '2027-03-29' },
    { ambiente: 'produção', data: '2027-05-03' },
  ]);
});

Deno.test('data adiada: vale a última', () => {
  assertEquals(extractVigencias('Regra de Validação obrigatória em produção a partir de 05/10/2026 14/12/2026.'), [{ ambiente: 'produção', data: '2026-12-14' }]);
});

Deno.test('sem data não gera evento', () => {
  assertEquals(extractVigencias('Rejeição em produção conforme cronograma'), []);
});

Deno.test('agrupa por data e NT', () => {
  const cal = montarCalendario([
    { doc_type: 'nfe', codigo_rejeicao: '679', regra_validacao: 'VC02-40', descricao_regra: 'Implantação em Produção em 14/12/2026', nt: 'NT 2025.002', versao: '1.61' },
    { doc_type: 'nfce', codigo_rejeicao: '679', regra_validacao: 'VC02-40', descricao_regra: 'Implantação em Produção em 14/12/2026', nt: 'NT 2025.002', versao: '1.61' },
    { doc_type: 'cte', codigo_rejeicao: '380', regra_validacao: null, descricao_regra: 'aplicada em produção somente a partir de 05/01/2026', nt: 'NT 2025.001', versao: '1.14b' },
  ]);
  assertEquals(cal.map((e) => [e.data, e.nt, e.doc_types.join(','), e.regras.length]), [
    ['2026-01-05', 'NT 2025.001', 'cte', 1],
    ['2026-12-14', 'NT 2025.002', 'nfe,nfce', 1],
  ]);
});

Deno.test('descarta datas anteriores ao ano da NT', () => {
  const cal = montarCalendario([
    { doc_type: 'nfe', codigo_rejeicao: '508', regra_validacao: 'N12-70', descricao_regra: 'Regra implantada em Produção em 01/07/2016', nt: 'NT 2025.002', versao: '1.61' },
    { doc_type: 'nfe', codigo_rejeicao: '1115', regra_validacao: 'UB12-10', descricao_regra: 'Implementação em Homologação em 01/07/2026', nt: 'NT 2025.002', versao: '1.61' },
  ]);
  assertEquals(cal.map((e) => e.data), ['2026-07-01']);
});
