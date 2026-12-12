// A correção de documentos carrega no Deno (como na api-v1) e funciona.
import { assertEquals, assert } from 'jsr:@std/assert@1';
import './fiscal_core.js';
import './correcao_core.js';

// deno-lint-ignore no-explicit-any
const C = (globalThis as any).CorrecaoCore;

Deno.test('correção roda no Deno: simula e corrige o XML de exemplo', async () => {
  const xml = await Deno.readTextFile(new URL('../../../tests/frontend/fixtures/nfe-calc.xml', import.meta.url));
  const antes = C.simular(xml);
  assertEquals(antes.passaria, false);
  assertEquals(antes.proxima.codigo, '629');
  const r = C.corrigirXml(xml);
  assertEquals(r.mudancas.length, 3);
  assert(C.simular(r.xml).passaria);
});
