import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { ilikeContains, isIsoDate, normalizeUf, quoteFilterValue } from './postgrest_filter.ts';

Deno.test('quoteFilterValue wraps in quotes and escapes quote/backslash', () => {
  assertEquals(quoteFilterValue('a,b(c)'), '"a,b(c)"');
  assertEquals(quoteFilterValue('x"y\\z'), '"x\\"y\\\\z"');
});

Deno.test('regressão: ilikeContains neutraliza sintaxe de filtro e curingas (q=a,b(c)%)', () => {
  assertEquals(ilikeContains('a,b(c)%'), '"%a,b(c)\\\\%%"');
  assertEquals(ilikeContains('cBenef'), '"%cBenef%"');
});

Deno.test('normalizeUf aceita só 2 letras', () => {
  assertEquals(normalizeUf('sp'), 'SP');
  assertEquals(normalizeUf(' rj '), 'RJ');
  assertEquals(normalizeUf('SP,id.not.is.null'), null);
  assertEquals(normalizeUf(''), null);
  assertEquals(normalizeUf(undefined), null);
});

Deno.test('isIsoDate rejeita datas inválidas ou com sintaxe de filtro', () => {
  assertEquals(isIsoDate('2026-12-10'), true);
  assertEquals(isIsoDate('2026-02-30'), false);
  assertEquals(isIsoDate('2026-01-01,id.not.is.null'), false);
});
