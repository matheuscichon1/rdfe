import { assertEquals } from 'jsr:@std/assert@1';
import { detectarDivergencia, mensagemDigitada } from './divergencia.ts';

const BASE_345 = 'Rejeição: Chave de acesso da NF-e referenciada de exportação indireta inexistente';

Deno.test('divergência: mensagem de outro erro é apontada', () => {
  const d = detectarDivergencia('Rejeição 345: NCM inexistente na tabela', '345', BASE_345);
  assertEquals(d?.codigo, '345');
  assertEquals(d?.mensagem_digitada, 'NCM inexistente na tabela');
});

Deno.test('divergência: mesma mensagem não gera aviso', () => {
  const base = 'Rejeição: Duplicidade de NF-e, com diferença na Chave de Acesso';
  assertEquals(detectarDivergencia('Rejeição 539: Duplicidade de NF-e com diferença na chave de acesso', '539', base), null);
});

Deno.test('divergência: só o código, ou pergunta curta, não compara', () => {
  assertEquals(detectarDivergencia('Rejeição 539', '539', BASE_345), null);
  assertEquals(detectarDivergencia('Como corrigir a 539?', '539', BASE_345), null);
  assertEquals(detectarDivergencia('rejeição 345: erro', '345', BASE_345), null);
});

Deno.test('divergência: sem mensagem na base não avisa', () => {
  assertEquals(detectarDivergencia('Rejeição 345: NCM inexistente na tabela', '345', ''), null);
});

Deno.test('mensagemDigitada tira o código e a pontuação', () => {
  assertEquals(mensagemDigitada('Rejeição 482 - CNPJ do emitente inválido', '482'), 'CNPJ do emitente inválido');
});
