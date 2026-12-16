import { assert, assertEquals } from 'jsr:@std/assert@1';
import { lerResolucao, resolucaoParaMaterial } from './resolucoes.ts';

const ID = '0b6b1d5e-3c1a-4b5e-9a3e-1f2d3c4b5a69';

Deno.test('resolucoes: o problema é a primeira mensagem e o seguimento entra na conversa', () => {
  const r = lerResolucao({
    pergunta: 'Era reenvio mesmo, e agora?',
    doc_type: 'nfe',
    conversa: [{ pergunta: 'Rejeição 539 na nota 123', resposta: 'Você está reenviando a mesma nota?' }],
    resposta: { texto: 'Consulte o protocolo pela chave e use a autorização já existente.', passos: ['Consultar', ''], fontes: [{ id: ID, titulo: 'NT 2023.004' }, { id: 'x', titulo: 'Sem id' }] },
  }, ['539', '539']);
  assert(r);
  assertEquals(r.pergunta, 'Rejeição 539 na nota 123');
  assertEquals(r.conversa.at(-1)?.pergunta, 'Era reenvio mesmo, e agora?');
  assertEquals(r.passos, ['Consultar']);
  assertEquals(r.source_ids, [ID]);
  assertEquals(r.codigos, ['539']);
  assertEquals(r.doc_type, 'nfe');
});

Deno.test('resolucoes: sem resposta útil não guarda e mascara CNPJ', () => {
  assertEquals(lerResolucao({ pergunta: 'Rejeição 539', resposta: { texto: 'curta' } }, []), null);
  const r = lerResolucao({ pergunta: 'Erro no CNPJ 12.345.678/0001-90', doc_type: 'xyz', resposta: { texto: 'Corrija o cadastro do destinatário na tela de clientes.' } }, []);
  assert(r && !r.pergunta.includes('12.345.678'));
  assertEquals(r?.doc_type, null);
});

Deno.test('resolucoes: material diz quem confirmou e que a norma prevalece', () => {
  const t = resolucaoParaMaterial({ id: ID, pergunta: 'Rejeição 539', resposta: 'Use o protocolo existente.', passos: ['Consultar a chave'], status: 'pendente', votos_sim: 3, confirmado_em: '2026-12-10T12:00:00Z', rank: 1 });
  assert(t.includes('confirmada por 3 pessoas'));
  assert(t.includes('10/12/2026'));
  assert(t.includes('a norma prevalece'));
  assert(t.includes('1. Consultar a chave'));
});
