import { assertEquals } from 'jsr:@std/assert@1';

Deno.test('cenário conversa guarda a mensagem livre com parágrafos', async () => {
  const { lerFormatoSuporte, textoDoFormato } = await import('./formato_suporte.ts');
  const f = lerFormatoSuporte({ cenario: 'conversa', mensagem: 'Primeiro parágrafo.\n\nSegundo   parágrafo.' });
  assertEquals(f.cenario, 'conversa');
  assertEquals(f.mensagem, 'Primeiro parágrafo.\n\nSegundo parágrafo.');
  assertEquals(textoDoFormato(f).includes('Segundo parágrafo.'), true);
  assertEquals(lerFormatoSuporte({ cenario: 'conversa', mensagem: '' }).cenario, 'solucao');
});
