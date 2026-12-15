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

Deno.test('mascararSensiveis esconde CNPJ, CPF e chave de acesso', async () => {
  const { mascararSensiveis } = await import('./conversa.ts');
  const chave = '35210112345678000190550010000012341000012345'.padEnd(44, '0').slice(0, 44);
  const t = mascararSensiveis(`CNPJ 12.345.678/0001-90, CPF 123.456.789-09 e chave ${chave}`);
  assertEquals(t.includes('12.345.678'), false);
  assertEquals(t.includes('123.456.789'), false);
  assertEquals(t.includes(chave), false);
  assertEquals(t.includes(`chave final ...${chave.slice(-4)}`), true);
});

Deno.test('linhaDeTurno avisa o limite no 6º turno e após 3 triagens', async () => {
  const { linhaDeTurno } = await import('./conversa.ts');
  assertEquals(linhaDeTurno([]), 'TURNO ATUAL: 1 de 6.');
  const tri = ['Cliente: a', 'Copiloto: x Pergunta: y?', 'Cliente: b', 'Copiloto: x Pergunta: y?', 'Cliente: c', 'Copiloto: x Pergunta: y?'];
  assertEquals(linhaDeTurno(tri).includes('LIMITE ATINGIDO'), true);
});

Deno.test('lerContextoJson mascara dados sensíveis e vira uma linha de contexto', async () => {
  const { lerContextoJson } = await import('./conversa.ts');
  assertEquals(lerContextoJson(''), []);
  assertEquals(lerContextoJson(undefined), []);
  const l = lerContextoJson('uf: PR; cnpj: 12.345.678/0001-90; modelo: 55');
  assertEquals(l.length, 1);
  assertEquals(l[0].startsWith('JSON enviado pelo cliente'), true);
  assertEquals(l[0].includes('12.345.678'), false);
});
