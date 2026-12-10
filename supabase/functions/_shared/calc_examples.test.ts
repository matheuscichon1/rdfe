import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { buildCalcExample, detectCalcTopic, parseCalcInputs } from './calc_examples.ts';

Deno.test('detectCalcTopic: só com pedido de cálculo e tributo conhecido', () => {
  assertEquals(detectCalcTopic('como funciona o cálculo da base simples do ICMS?'), 'icms_simples');
  assertEquals(detectCalcTopic('como calcular ICMS ST com MVA'), 'icms_st');
  assertEquals(detectCalcTopic('exemplo de cálculo do DIFAL'), 'difal');
  assertEquals(detectCalcTopic('base de cálculo do IPI'), 'ipi');
  assertEquals(detectCalcTopic('como calcula PIS e COFINS'), 'pis_cofins');
  assertEquals(detectCalcTopic('cálculo da CBS em 2026'), 'ibs_cbs');
  assertEquals(detectCalcTopic('ICMS com redução de base, como calcular?'), 'icms_reducao');
  assertEquals(detectCalcTopic('quando o grupo gIBSCBS é obrigatório?'), null);
  assertEquals(detectCalcTopic('o que é ICMS?'), null);
});

Deno.test('parseCalcInputs: valores em formato brasileiro', () => {
  const { inputs, informados } = parseCalcInputs('calcule o ICMS de uma venda de R$ 2.500,00 com frete de 150 e alíquota de 12%');
  assertEquals(inputs.valor, 2500);
  assertEquals(inputs.frete, 150);
  assertEquals(inputs.aliquota, 12);
  assertEquals(informados.sort(), ['alíquota', 'frete', 'valor']);
});

Deno.test('ICMS base simples: conta do exemplo padrão', () => {
  const ex = buildCalcExample('como funciona o cálculo da base simples do icms')!;
  assertEquals(ex.topico, 'icms_simples');
  // 1000 + 100 + 0 + 0 − 50 = 1050; × 18% = 189
  assertEquals(ex.resultado.map((r) => r.valor), ['1.050,00', '189,00']);
  assert(ex.base_legal.some((b) => b.norma === 'LC 87/1996' && b.dispositivo === 'art. 13, I'));
  assertEquals(ex.valores_da_pergunta, []);
});

Deno.test('ICMS com valores da pergunta', () => {
  const ex = buildCalcExample('calcule o ICMS de produtos de 2.000,00, frete 0, desconto 0 e alíquota 12%')!;
  assertEquals(ex.resultado.map((r) => r.valor), ['2.000,00', '240,00']);
});

Deno.test('ICMS-ST: base com IPI e MVA, menos ICMS próprio', () => {
  const ex = buildCalcExample('como calcular icms st')!;
  // próprio 1050×18% = 189; base ST (1000+100+100−50)×1,4 = 1610; 1610×18% = 289,80 − 189 = 100,80
  assertEquals(ex.resultado.map((r) => r.valor), ['189,00', '1.610,00', '100,80']);
});

Deno.test('DIFAL: base única e base dupla', () => {
  const ex = buildCalcExample('exemplo de cálculo do difal')!;
  // única: 1050 × 6% = 63; dupla: (1050 − 126)/0,82 = 1126,83 × 18% = 202,83 − 126 = 76,83
  assertEquals(ex.resultado.map((r) => r.valor), ['63,00', '76,83']);
});

Deno.test('IPI, PIS/COFINS, IBS/CBS e redução', () => {
  assertEquals(buildCalcExample('base de cálculo do ipi')!.resultado.map((r) => r.valor), ['1.050,00', '105,00']);
  // receita 950; ICMS 171; base 779; PIS 12,85; COFINS 59,20
  assertEquals(buildCalcExample('como calcular pis cofins')!.resultado.map((r) => r.valor), ['779,00', '12,85', '59,20']);
  assertEquals(buildCalcExample('cálculo da cbs')!.resultado.map((r) => r.valor), ['9,00', '1,00']);
  // 1050 × 0,8 = 840; × 18% = 151,20
  assertEquals(buildCalcExample('como calcular icms com redução de base')!.resultado.map((r) => r.valor), ['840,00', '151,20']);
});
