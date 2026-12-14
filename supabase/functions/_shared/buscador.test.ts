import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { buscarNoBuscador, montarResposta, normasNoTexto, textoPuro } from './buscador.ts';

Deno.test('textoPuro tira <mark> e desfaz o escape', () => {
  assertEquals(textoPuro('base de <mark>c&aacute;lculo</mark> &amp; &lt;vBC&gt;'), 'base de c&aacute;lculo & <vBC>');
});

Deno.test('normasNoTexto: lei, LC com artigo, convênio, NT; sem duplicar', () => {
  const t = 'Conforme a LC 87/1996, art. 13, I, e a Lei Complementar nº 87/1996. Convênio ICMS 142/2018 e Ajuste SINIEF 07/05. Ver a NT 2025.002 e a Lei 10.833/2003.';
  assertEquals(normasNoTexto(t), ['Lei Complementar 87/1996, art. 13, I', 'Convênio ICMS 142/2018', 'Ajuste SINIEF 07/05', 'Lei 10.833/2003', 'NT 2025.002']);
  assertEquals(normasNoTexto('o valor 18/2026 sem tipo de norma'), []);
});

Deno.test('montarResposta: base legal só do que está nos trechos', () => {
  const r = montarResposta('base do icms', {
    total: 2,
    results: [
      { url: 'https://www.planalto.gov.br/lcp87', host: 'www.planalto.gov.br', title_html: 'LCP 87', snippet_html: 'Art. 13. A <mark>base</mark> de cálculo do imposto é… (LC 87/1996, art. 13)' },
      { url: 'javascript:alert(1)', host: 'x', title_html: 'ruim', snippet_html: 'Lei 1/2000' },
      { url: 'https://sefaz.sp.gov.br/x', host: 'sefaz.sp.gov.br', title_html: 'Perguntas', snippet_html: 'sem norma aqui' },
    ],
  });
  assertEquals(r.trechos.length, 2);
  assertEquals(r.base_legal, [{ texto: 'Lei Complementar 87/1996, art. 13', fonte_url: 'https://www.planalto.gov.br/lcp87' }]);
  assertEquals(r.sem_base_legal, false);
  assertEquals(r.modelo, 'buscador-local');
});

Deno.test('buscarNoBuscador: monta a URL, trata 400 e erro', async () => {
  let chamada = '';
  const ok = (async (u: string) => { chamada = u; return new Response(JSON.stringify({ total: 0, results: [] })); }) as unknown as typeof fetch;
  const r = await buscarNoBuscador('http://buscador:8000/', '  base   do ICMS ', ok);
  assertEquals(chamada, 'http://buscador:8000/search?q=base%20do%20ICMS&limit=8');
  assertEquals(r.trechos, []);
  const r400 = await buscarNoBuscador('http://b', '"', (async () => new Response('{}', { status: 400 })) as unknown as typeof fetch);
  assertEquals(r400.total, 0);
  await assertRejects(() => buscarNoBuscador('http://b', 'x', (async () => new Response('', { status: 500 })) as unknown as typeof fetch));
  await assertRejects(() => buscarNoBuscador('ftp://b', 'x', ok));
});

Deno.test('respostaDaTavily: monta trechos, fontes e base legal citada na página', async () => {
  const { respostaDaTavily } = await import('./buscador.ts');
  const r = respostaDaTavily('IBS na NF-e', [
    { titulo: 'Reforma <b>tributária</b>', url: 'https://exemplo.gov.br/a', trecho: 'Conforme a Lei Complementar 214/2025, art. 1, o IBS...' },
    { titulo: 'Sem url válida', url: 'ftp://x', trecho: 'ignorar' },
  ]);
  if (r.trechos.length !== 1) throw new Error('esperava 1 trecho, veio ' + r.trechos.length);
  if (r.trechos[0].titulo !== 'Reforma <b>tributária</b>') throw new Error('título: ' + r.trechos[0].titulo);
  if (r.modelo !== 'tavily') throw new Error('modelo');
  if (!r.base_legal.some((b) => b.texto.startsWith('Lei Complementar 214/2025'))) throw new Error('base legal: ' + JSON.stringify(r.base_legal));
  if (!r.texto.includes('1 página')) throw new Error(r.texto);
});

Deno.test('respostaDaTavily: sem resultados', async () => {
  const { respostaDaTavily } = await import('./buscador.ts');
  const r = respostaDaTavily('x', []);
  if (r.trechos.length !== 0 || !r.sem_base_legal) throw new Error('vazio');
});
