import { assert, assertEquals } from 'jsr:@std/assert@1';
import { camposDaTela, linhasDeTela, telaInformada, telasDoDocumento } from './telas_cavok.ts';

Deno.test('telas do documento: NF-e lista a emissão e as parametrizações', () => {
  const nomes = telasDoDocumento('nfe').map((t) => t.id);
  assert(nomes.includes('nfe') && nomes.includes('tabela2') && nomes.includes('cliente'));
  assert(!nomes.includes('mdfe'));
});

Deno.test('tela informada: apelido e nome do menu, a mais recente vale', () => {
  assertEquals(telaInformada(['dá erro na tela de parametrizações'], 'nfe')?.id, 'tabela2');
  assertEquals(telaInformada(['no cadastro de clientes'], 'nfe')?.id, 'cliente');
  assertEquals(telaInformada(['achei que era no cliente, mas é na Sede'], 'nfe')?.id, 'sede');
  assertEquals(telaInformada(['CT-e aéreo'], 'cte')?.id, 'cteaero');
  assertEquals(telaInformada(['não sei'], 'nfe'), null);
});

Deno.test('campos da tela: casa pela tag citada no erro', () => {
  const t = telasDoDocumento('nfe').find((x) => x.id === 'nfe')!;
  const campos = camposDaTela(t, ['Rejeição: natureza da operação (natOp) inválida']);
  assert(campos.some((c) => c.tags.includes('natOp')));
  assert(campos.every((c) => c.tela === 'nfe'));
});

Deno.test('linhas do prompt: opções só sem campo mapeado', () => {
  const opcoes = telasDoDocumento('mdfe');
  assertEquals(linhasDeTela(null, opcoes, false), []);
  assert(linhasDeTela(null, opcoes, true)[1].startsWith('TELAS DO CAVOK DESTE DOCUMENTO'));
  assert(linhasDeTela(opcoes[0], opcoes, true)[1].startsWith('TELA DO CAVOK INFORMADA'));
});
