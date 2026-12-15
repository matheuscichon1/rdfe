import { assertEquals } from 'jsr:@std/assert@1';
import { curarItem, type DecisaoCurador, foraDoEscopo, type ItemColeta, lerDecisaoCurador } from './curador.ts';

const ent = {
  titulo: 'NT 2026.002', tipo_registro: 'norma_nt', modelos: ['55', '65', 'nfse'], uf: 'pr', municipio_ibge: '4106902', padrao_nfse: 'nacional',
  referencia_fonte: 'NT 2026.002', regra_e_condicoes: 'Vale para NF-e de saída. CNPJ 12.345.678/0001-90.', excecoes_e_limites: '', orientacao_resposta_chat: 'Pergunte o regime.',
  dados_estruturados: { codigos_relacionados: ['539'], tags_ou_campos: ['tpNF'] }, pontos_em_aberto: [],
};
const json = (o: unknown) => JSON.stringify(o);
const item = (p: Partial<ItemColeta> = {}): ItemColeta => ({ statusNovidade: 'novo_documento', tipoFonte: 'Nota Técnica', metadados: 'NT 2026.002 https://x', conteudo: 'NF-e: a rejeição 539 passa a valer. '.repeat(10), ...p });
const dec = (p: Partial<DecisaoCurador>): DecisaoCurador => ({ publicar: false, status: 'alinhado', requer_revisao_humana: false, motivo_decisao: 'ok', substitui_referencia: null, mensagem_para_agente_chat: null, entendimento_consolidado: null, ...p });

Deno.test('lerDecisaoCurador: sanitiza LGPD, normaliza modelos e UF', () => {
  const d = lerDecisaoCurador(json({ publicar: true, status: 'alinhado', requer_revisao_humana: false, motivo_decisao: 'ok', substitui_referencia: null, mensagem_para_agente_chat: null, entendimento_consolidado: ent }));
  assertEquals(d?.publicar, true);
  assertEquals(d?.entendimento_consolidado?.modelos, ['55', 'nfse']);
  assertEquals(d?.entendimento_consolidado?.uf, 'PR');
  assertEquals(d?.entendimento_consolidado?.regra_e_condicoes.includes('12.345.678'), false);
});

Deno.test('lerDecisaoCurador: não publica sem entendimento, e ressalva exige revisão humana', () => {
  assertEquals(lerDecisaoCurador(json({ publicar: true, status: 'alinhado', entendimento_consolidado: null }))?.publicar, false);
  const r = lerDecisaoCurador(json({ publicar: true, status: 'consolidado_com_ressalva', requer_revisao_humana: false, entendimento_consolidado: ent }));
  assertEquals(r?.requer_revisao_humana, true);
  assertEquals(lerDecisaoCurador('lixo'), null);
  assertEquals(lerDecisaoCurador(json({ status: 'inventado' })), null);
});

Deno.test('foraDoEscopo: só NFC-e descarta; NFC-e junto com NF-e passa', () => {
  assertEquals(foraDoEscopo(item({ conteudo: 'Regras da NFC-e modelo 65 para o varejo. '.repeat(5) })), true);
  assertEquals(foraDoEscopo(item({ conteudo: 'NF-e e NFC-e: regra do grupo IBS. '.repeat(5) })), false);
});

Deno.test('curarItem: sem novidade e fora do escopo não chamam a IA', async () => {
  let chamadas = 0;
  const pontas = { curador: () => { chamadas++; return Promise.resolve(null); }, leituraDoChat: () => { chamadas++; return Promise.resolve(''); } };
  assertEquals((await curarItem(item({ statusNovidade: 'sem_alteracao' }), pontas)).decisao.status, 'ignorado_sem_novidade');
  assertEquals((await curarItem(item({ conteudo: 'Só NFC-e modelo 65, varejo. '.repeat(8) }), pontas)).decisao.status, 'descartado_escopo');
  assertEquals(chamadas, 0);
});

Deno.test('curarItem: alinhado na 1ª rodada; ajustar_chat refaz com a réplica', async () => {
  const replicas: (string | null)[] = [];
  let n = 0;
  const pontas = {
    leituraDoChat: (_: ItemColeta, r: string | null) => { replicas.push(r); return Promise.resolve('leitura'); },
    curador: () => Promise.resolve(++n === 1 ? dec({ status: 'ajustar_chat', mensagem_para_agente_chat: 'Faltou a exceção do Simples.' }) : dec({ status: 'alinhado', publicar: true })),
  };
  const r = await curarItem(item(), pontas);
  assertEquals(r.rodadas, 2);
  assertEquals(r.decisao.status, 'alinhado');
  assertEquals(replicas, [null, 'Faltou a exceção do Simples.']);
});

Deno.test('curarItem: sem consenso em 3 rodadas consolida com ressalva e pede revisão', async () => {
  let rodadas = 0;
  const pontas = {
    leituraDoChat: () => Promise.resolve('x'),
    curador: () => { rodadas++; return Promise.resolve(dec({ status: 'ajustar_chat', mensagem_para_agente_chat: 'de novo' })); },
  };
  const r = await curarItem(item(), pontas, 10);
  assertEquals(rodadas, 3);
  assertEquals(r.decisao.status, 'consolidado_com_ressalva');
  assertEquals(r.decisao.requer_revisao_humana, true);
  assertEquals(r.decisao.publicar, false);
});

Deno.test('curarItem: falha da IA vira revisão humana, sem publicar', async () => {
  const r = await curarItem(item(), { leituraDoChat: () => Promise.resolve('x'), curador: () => Promise.resolve(null) });
  assertEquals(r.decisao.requer_revisao_humana, true);
  assertEquals(r.decisao.publicar, false);
});
