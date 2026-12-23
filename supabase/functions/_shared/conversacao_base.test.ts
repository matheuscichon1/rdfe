import { assert, assertEquals, assertMatch } from 'jsr:@std/assert@1';
import { montarConversacaoBase } from './conversacao_base.ts';
import { camposAfetados, type CampoAfetado, type Material } from './resumo_base.ts';
import { ehAssuntoFiscal } from './tema_fiscal.ts';

const vazio: Material = { pergunta: '', regrasDoCodigo: [], regrasPorTermo: [], regrasCavok: [], trechos: [], duvidas: [] };
const rejeicao = (codigo: string, msg: string): Material => ({
  ...vazio, pergunta: `Rejeição ${codigo}: ${msg}`, regrasDoCodigo: [{ codigo_rejeicao: codigo, mensagem_oficial: msg }],
});

Deno.test('rejeição sem IA vem no formato do Copiloto, com os passos da base', () => {
  const material = rejeicao('539', 'Duplicidade de NF-e, com diferença na Chave de Acesso');
  const r = montarConversacaoBase({ material, campos: camposAfetados(material), resumo: '' });
  assertEquals(r.suporte?.cenario, 'solucao');
  assertMatch(r.suporte!.causa_raiz, /Rejeição 539: Duplicidade/);
  assert(r.suporte!.como_resolver.length > 0, 'a base sintetizada traz o passo da 539');
});

Deno.test('rejeição sem tela nem passo na base diz isso, sem inventar', () => {
  const r = montarConversacaoBase({ material: rejeicao('9999', 'Mensagem qualquer do teste'), campos: [], resumo: '' });
  assertMatch(r.suporte!.onde_ajustar, /ainda não tem a tela do CAVOK mapeada/);
  assertEquals(r.suporte!.como_resolver, []);
});

Deno.test('campo possível não vira certeza e vai com menu e rota', () => {
  const campo: CampoAfetado = { tela: 'nfe', menu: 'Financeiro > Notas fiscais > NF-e', rota: '/cvk/contabil/nfe/', campo: 'NCM', grau: 'possivel', tags: ['NCM'], itens: [], confirmar: false };
  const r = montarConversacaoBase({ material: rejeicao('778', 'Informado NCM inexistente'), campos: [campo], resumo: '' });
  assertEquals([r.campos[0].menu, r.campos[0].rota, r.campos[0].grau], [campo.menu, campo.rota, 'possivel']);
  assertMatch(r.suporte!.onde_ajustar, /^Possíveis campos, para conferir: Financeiro/);
});

Deno.test('fora do tema: sem campos e sem o que a busca achou por coincidência', () => {
  const material = { ...vazio, pergunta: 'Qual a capital da França?', trechos: ['Revenda de Bens de Capital', 'Zona Franca de Manaus'] };
  const r = montarConversacaoBase({ material, campos: [], resumo: '', foraDoTema: !ehAssuntoFiscal(material.pergunta) });
  assertEquals([r.modo, r.cobertura, r.campos.length, r.passos.length], ['fora_da_base', 'sem_base', 0, 0]);
  assert(!/Manaus|Capital/.test(r.resposta));
});

Deno.test('assunto: fora do tema', () => {
  for (const p of ['Qual a capital da França?', 'Quem ganhou o jogo ontem?', 'previsão do tempo para amanhã', 'receita de bolo de leite', 'me conte uma piada']) {
    assertEquals(ehAssuntoFiscal(p), false, p);
  }
});

Deno.test('assunto: na dúvida, é do tema', () => {
  for (const p of [
    'qual o prazo de cancelamento?', 'mas como posso achar o ncm', 'ONDE POSSO INCLUIR O CBNEF', 'icms st quando usar?',
    'O redutor de ajuste do imóvel passa para quem compra?', 'Bicicletas sem motor podem ser importadas sob o regime de loja franca em fronteira terrestre?',
    'Fusão, cisão ou integralização de capital com bens paga imposto?', 'Vendo para a zona franca, muda algo?', 'O que é DU-E?', '539', 'vICMSDeson',
    'Quem pode ser nanoempreendedor?', 'qual lei trata disso?',
  ]) assertEquals(ehAssuntoFiscal(p), true, p);
});
