// A página (docs/fiscal-core.js) e a api-v1 usam o mesmo núcleo fiscal.
import { assertEquals, assert } from 'jsr:@std/assert@1';

Deno.test('cópia do núcleo fiscal é igual à da página', async () => {
  const pagina = await Deno.readTextFile(new URL('../../../docs/fiscal-core.js', import.meta.url));
  const funcao = await Deno.readTextFile(new URL('./fiscal_core.js', import.meta.url));
  assertEquals(funcao, pagina, 'rode: cp docs/fiscal-core.js supabase/functions/_shared/fiscal_core.js');
});

Deno.test('cópia da tabela de cClassTrib é igual à da página', async () => {
  const pagina = await Deno.readTextFile(new URL('../../../docs/data/cclasstrib.json', import.meta.url));
  const funcao = await Deno.readTextFile(new URL('./cclasstrib.json', import.meta.url));
  assertEquals(funcao, pagina, 'rode: cp docs/data/cclasstrib.json supabase/functions/_shared/cclasstrib.json');
});

Deno.test('cópia da tabela por UF é igual à da página', async () => {
  const pagina = await Deno.readTextFile(new URL('../../../docs/data/uf.json', import.meta.url));
  const funcao = await Deno.readTextFile(new URL('./uf.json', import.meta.url));
  assertEquals(funcao, pagina, 'rode: cp docs/data/uf.json supabase/functions/_shared/uf.json');
});

Deno.test('núcleo carrega no Deno e audita', async () => {
  await import('./fiscal_core.js');
  // deno-lint-ignore no-explicit-any
  const F = (globalThis as any).FiscalCore;
  assert(F.validCnpj('11.222.333/0001-81'));
  const m = F.modelFromFocus({ natureza_operacao: 'Venda', tipo_documento: 1, local_destino: 1, finalidade_emissao: 1, items: [{ cfop: '6102', quantidade_comercial: 2, valor_unitario_comercial: 10, valor_bruto: 20 }] });
  assertEquals(F.audit(m).map((f: { codigo: string }) => f.codigo), ['732']);
});

Deno.test('dicionário de campos do CAVOK: cópia da função igual à da página', async () => {
  const pagina = await Deno.readTextFile(new URL('../../../docs/data/cavok-campos.json', import.meta.url));
  const funcao = await Deno.readTextFile(new URL('./cavok_campos.json', import.meta.url));
  if (pagina !== funcao) throw new Error('Rode: cp docs/data/cavok-campos.json supabase/functions/_shared/cavok_campos.json');
});

Deno.test('cópia da correção de documentos é igual à da página', async () => {
  const pagina = await Deno.readTextFile(new URL('../../../docs/correcao-core.js', import.meta.url));
  const funcao = await Deno.readTextFile(new URL('./correcao_core.js', import.meta.url));
  assertEquals(funcao, pagina, 'rode: cp docs/correcao-core.js supabase/functions/_shared/correcao_core.js');
});
