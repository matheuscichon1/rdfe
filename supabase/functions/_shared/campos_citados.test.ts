import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { camposCitadosNaResposta } from './resumo_base.ts';

Deno.test('campos citados pela tag: CT-e vai para as telas de CT-e, não para a parametrização da NF-e', () => {
  const r = camposCitadosNaResposta('Ajuste o Valor a receber (vRec) para no máximo o Valor da prestação (vTPrest). Confira o Valor do IBS (vIBS).', 'cte');
  const telas = new Set(r.map((c) => c.tela));
  assert(telas.has('cteos'));
  assert(telas.has('cteaero'));
  assert(!telas.has('tabela2'));
  assert(!telas.has('nfe'));
  assert(r.some((c) => c.campo === 'Valor a Receber' && c.menu.endsWith('CTe - OS')));
});

Deno.test('campos citados: sem tag no texto, nada', () => {
  assertEquals(camposCitadosNaResposta('Confira o valor a receber.', 'cte'), []);
});
