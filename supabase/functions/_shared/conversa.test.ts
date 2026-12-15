import { assertEquals } from 'jsr:@std/assert@1';
import { lerConversa, MAX_TURNOS } from './conversa.ts';

Deno.test('conversa: monta as linhas e guarda só o que o cliente disse', () => {
  const c = lerConversa([{ pergunta: 'Deu rejeição 539', resposta: 'Você está reenviando?' }, { pergunta: 'Sim, reenviando', resposta: '' }]);
  assertEquals(c.linhas, ['Cliente: Deu rejeição 539', 'Copiloto: Você está reenviando?', 'Cliente: Sim, reenviando']);
  assertEquals(c.perguntas, ['Deu rejeição 539', 'Sim, reenviando']);
});

Deno.test('conversa: lixo, turno sem pergunta e excesso são descartados', () => {
  assertEquals(lerConversa('x'), { linhas: [], perguntas: [] });
  assertEquals(lerConversa([null, 3, { resposta: 'a' }]), { linhas: [], perguntas: [] });
  const muitos = Array.from({ length: 10 }, (_, i) => ({ pergunta: `p${i}`, resposta: '' }));
  const c = lerConversa(muitos);
  assertEquals(c.perguntas.length, MAX_TURNOS);
  assertEquals(c.perguntas[0], 'p4');
});

Deno.test('conversa: texto longo é cortado', () => {
  const c = lerConversa([{ pergunta: 'a'.repeat(5000), resposta: 'b'.repeat(5000) }]);
  assertEquals(c.perguntas[0].length, 600);
});
