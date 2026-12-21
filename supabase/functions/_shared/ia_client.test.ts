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

// OpenRouter: 200 com "error" no corpo, linhas ": OPENROUTER PROCESSING"
// antes do JSON e corpo que não é JSON. O motivo final lista cada modelo.
Deno.test('lista de modelos: motivo de cada falha e erro dentro de 200', async () => {
  const ac = new AbortController();
  const srv = Deno.serve({ port: 0, signal: ac.signal, onListen() {} }, async (req) => {
    const b = await req.json();
    if (b.model === 'erro200:free') {
      return new Response('{"error":{"code":429,"message":"Provider returned error","metadata":{"raw":"rate-limited upstream"}}}', { status: 200 });
    }
    if (b.model === 'html:free') return new Response('<html>gateway</html>', { status: 200 });
    const r = { resposta: 'Resposta depois de linhas de espera.', passos: [], campos: [], cobertura: 'parcial' };
    return new Response(': OPENROUTER PROCESSING\n\n: OPENROUTER PROCESSING\n\n' + JSON.stringify({ choices: [{ message: { content: JSON.stringify(r) } }] }));
  });
  const url = `http://127.0.0.1:${srv.addr.port}/v1`;
  const falha = await perguntarIACompativel(url, 'k', 'erro200:free, html:free', 'P');
  const ok = await perguntarIACompativel(url, 'k', 'espera:free', 'P');
  ac.abort();
  await srv.finished;
  assertEquals(falha.resposta, null);
  assertEquals(falha.motivo,
    'erro200:free: cota do provedor esgotada (provedor 429: Provider returned error: rate-limited upstream) | ' +
    'html:free: saída inválida (o provedor não devolveu JSON: <html>gateway</html>)');
  assertEquals(ok.resposta?.resposta, 'Resposta depois de linhas de espera.');
});

Deno.test('IA_API_URL sem endereço: chave de outro provedor recebe aviso claro', async () => {
  const r = await perguntarIACompativel('IA_API_URL', 'gsk-123', 'modelo-x', 'P');
  assertEquals(r.motivo, 'endereço do provedor inválido (IA_API_URL precisa começar com https://)');
});

// Ollama em servidor próprio: sem IA_API_KEY, o pedido vai sem Authorization.
Deno.test('Ollama sem chave: pedido sem cabeçalho Authorization', async () => {
  let auth: string | null = 'nao-lido';
  const ac = new AbortController();
  const srv = Deno.serve({ port: 0, signal: ac.signal, onListen() {} }, async (req) => {
    await req.json();
    auth = req.headers.get('authorization');
    const r = { resposta: 'Resposta do Ollama com tamanho suficiente.', passos: [], campos: [], cobertura: 'completa' };
    return Response.json({ model: 'qwen2.5:7b', choices: [{ message: { content: JSON.stringify(r) } }] });
  });
  const r = await perguntarIACompativel(`http://127.0.0.1:${srv.addr.port}/v1`, '', 'qwen2.5:7b', 'P');
  ac.abort();
  await srv.finished;
  assertEquals(auth, null);
  assertEquals(r.resposta?.resposta, 'Resposta do Ollama com tamanho suficiente.');
});
