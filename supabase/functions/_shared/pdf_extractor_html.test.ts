import { assertEquals, assert } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { extrairTextoDeHtmlComLinhas, decodificarHtml } from './pdf_extractor.ts';
Deno.test('linhas', () => {
  const h = '<html><head><title>x</title><style>a{}</style></head><body><nav>menu</nav><p>Art. 1&ordm; Esta Lei Complementar institui o IBS.</p><p><strike>Art. 2 revogado</strike></p><p>Par&aacute;grafo &#250;nico. Texto&nbsp;com   espa&ccedil;os.</p><table><tr><td>CST</td><td>000</td></tr></table></body></html>';
  assertEquals(extrairTextoDeHtmlComLinhas(h), 'Art. 1º Esta Lei Complementar institui o IBS.\nParágrafo único. Texto com espaços.\nCST 000');
});
Deno.test('latin1', () => {
  const b = new Uint8Array([...new TextEncoder().encode('<meta charset="iso-8859-1"><p>'), 0xe7, 0xe3, ...new TextEncoder().encode('o</p>')]);
  assert(decodificarHtml(b, 'text/html').includes('ção'));
});
