import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { lerRespostaIA, montarPromptIA, verificarResposta } from './ia_tributaria.ts';

const material = {
  pergunta: 'Qual a alíquota da CBS em 2026?',
  regrasDoCodigo: [],
  regrasPorTermo: [],
  regrasCavok: [],
  trechos: ['Se informado grupo CBS (gCBS), a alíquota de CBS deverá ser de 0,90 % para documento com data de emissão no ano de 2026.'],
  calculo: null,
  duvidas: [{ pergunta: 'Como foi o ano de teste da CBS?', resposta: 'Em 2026 a CBS de 0,9% é compensada com PIS e Cofins.', rank: 0.4 }],
};
const campos = [{ tela: 'tabela2', menu: 'Tabela 2', rota: '', campo: 'IBS/CBS: alíquotas e redução', grau: 'afetado' as const,
  tags: ['pCBS'], itens: [{ tag: 'pCBS', rotulo: 'Alíquota da CBS (%)' }], confirmar: false }];

Deno.test('prompt leva pergunta, material numerado e campos do CAVOK', () => {
  const p = montarPromptIA(material, campos, []);
  assert(p.startsWith('PERGUNTA: Qual a alíquota da CBS em 2026?'));
  assert(p.includes('[1] Resposta verificada para "Como foi o ano de teste da CBS?"'));
  assert(p.includes('[2] Trecho de norma: Se informado grupo CBS'));
  assert(p.includes('1. Tela Tabela 2 > IBS/CBS: alíquotas e redução — Alíquota da CBS (%) (pCBS)'));
});

Deno.test('verificador: fator de porcentagem do material passa', () => {
  const p = 'PERGUNTA: ICMS-ST\n\nMATERIAL:\n[1] MVA de 40% sobre a base.';
  const r = { resposta: 'Multiplique a base por 1,4 (MVA de 40%).', passos: [], campos: [], cobertura: 'completa' as const };
  assertEquals(verificarResposta(r, p), null);
  assert(String(verificarResposta({ ...r, resposta: 'Multiplique a base por 1,7.' }, p)).startsWith('número fora do material'));
});

Deno.test('verificador: números do material passam, inventados não', () => {
  const p = montarPromptIA(material, campos, []);
  const ok = { resposta: 'Em 2026 a alíquota da CBS é 0,9%, compensada com PIS e Cofins.', passos: ['Informe a Alíquota da CBS (pCBS) com 0,90.'], campos: [1], cobertura: 'completa' as const };
  assertEquals(verificarResposta(ok, p), null);
  const inventado = { ...ok, resposta: 'Em 2027 a alíquota da CBS sobe para 8,7%.' };
  assert(String(verificarResposta(inventado, p)).startsWith('número fora do material'));
  // Enumeração pequena passa.
  assertEquals(verificarResposta({ ...ok, passos: ['Há 2 pontos a conferir na nota.'] }, p), null);
});

Deno.test('verificador: resposta não cita fonte', () => {
  const p = montarPromptIA(material, campos, []);
  const r = { resposta: 'Conforme a NT 2025.002, a alíquota da CBS em 2026 é 0,9%.', passos: [], campos: [], cobertura: 'completa' as const };
  assertEquals(verificarResposta(r, p), 'cita fonte');
  assertEquals(verificarResposta({ ...r, resposta: 'Pelo art. 346 a CBS de 2026 é 0,9%.' }, p), 'cita fonte');
});

Deno.test('lerRespostaIA tolera campos faltando e recusa JSON inválido', () => {
  assertEquals(lerRespostaIA('não é json'), null);
  const r = lerRespostaIA('{"resposta":" Sim. ","passos":["a", 3, " "],"campos":[1,"2"],"cobertura":"outra"}');
  assertEquals(r, {
    resposta: 'Sim.', passos: ['a'], campos: [1], cobertura: 'parcial',
    suporte: { analise: '', causas: [], resposta_cliente: '', localizacao: '', preenchimento: [], alternativa: '', reenvio: '' },
  });
});

Deno.test('formato de suporte: lê as duas partes e confere os números delas também', () => {
  const r = lerRespostaIA(JSON.stringify({
    resposta: 'O Valor a Receber passou do Valor Total.', passos: [], campos: [], cobertura: 'completa',
    analise: 'A SEFAZ exige Valor a Receber menor ou igual ao Valor Total.', causas: ['Campo editado à mão', ''],
    resposta_cliente: 'O valor a receber está maior que o total.', localizacao: 'aba Valores',
    preenchimento: [{ campo: 'Valor a Receber', instrucao: 'Ajuste para no máximo o Valor Total.' }, { campo: '', instrucao: 'x' }],
    alternativa: '', reenvio: 'Salve e retransmita.',
  }))!;
  assertEquals(r.suporte!.causas, ['Campo editado à mão']);
  assertEquals(r.suporte!.preenchimento, [{ campo: 'Valor a Receber', instrucao: 'Ajuste para no máximo o Valor Total.' }]);
  assertEquals(verificarResposta(r, 'material sem números'), null);
  r.suporte!.reenvio = 'Retransmita em até 24 horas.';
  assertEquals(verificarResposta(r, 'material sem números'), 'número fora do material: 24');
});
