import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { perguntarIACompativel } from './ia_client.ts';

// Provedor falso: o primeiro modelo está no limite (429), o segundo responde
// em JSON dentro de cerca de markdown e recusa JSON Schema.
Deno.test('lista de modelos: pula o que está no limite e usa o próximo', async () => {
  const pedidos: string[] = [];
  const ac = new AbortController();
  const srv = Deno.serve({ port: 0, signal: ac.signal, onListen() {} }, async (req) => {
    const b = await req.json();
    pedidos.push(`${b.model}|${b.response_format.type}|${req.headers.get('authorization')}`);
    if (b.model === 'cheio:free') return new Response('{"error":{"message":"Provider returned error"}}', { status: 429 });
    if (b.response_format.type === 'json_schema') return new Response('{"error":{"message":"schema"}}', { status: 400 });
    const r = { resposta: 'Resposta de teste com tamanho suficiente.', passos: [], campos: [], cobertura: 'completa' };
    return Response.json({ model: b.model, choices: [{ message: { content: '```json\n' + JSON.stringify(r) + '\n```' } }] });
  });
  const url = `http://127.0.0.1:${srv.addr.port}/v1/chat/completions`;
  const r = await perguntarIACompativel(` "${url}" `, ' Bearer sk-or-v1-teste ', 'cheio:free, livre:free', 'PERGUNTA: x');
  ac.abort();
  await srv.finished;
  assertEquals(r.modelo, 'livre:free');
  assertEquals(r.resposta?.resposta, 'Resposta de teste com tamanho suficiente.');
  assertEquals(pedidos, ['cheio:free|json_schema|Bearer sk-or-v1-teste', 'livre:free|json_schema|Bearer sk-or-v1-teste', 'livre:free|json_object|Bearer sk-or-v1-teste']);
});
