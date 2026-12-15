import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { lerRespostaIA, montarPromptIA, verificarResposta } from './ia_tributaria.ts';

const material = {
  pergunta: 'Qual a alíquota da CBS em 2026?',
  regrasDoCodigo: [],
  regrasPorTermo: [],
  regrasCavok: [],
  trechos: ['Se informado grupo CBS (gCBS), a alíquota de CBS deverá ser de 0,90 % para documento com data de emissão no ano de 2026.'],
  calculo: null,
  duvidas: [{ pergunta: 'Como foi o ano de teste da CBS?', resposta: 'Em 2026 a CBS de 0,9% é compensada com PIS e Cofins.', rank: 0.4 }],
};
const campos = [{ tela: 'tabela2', menu: 'Tabela 2', rota: '', campo: 'IBS/CBS: alíquotas e redução', grau: 'afetado' as const,
  tags: ['pCBS'], itens: [{ tag: 'pCBS', rotulo: 'Alíquota da CBS (%)' }], confirmar: false }];

Deno.test('prompt leva pergunta, material numerado e campos do CAVOK', () => {
  const p = montarPromptIA(material, campos, []);
  assert(p.startsWith('PERGUNTA: Qual a alíquota da CBS em 2026?'));
  assert(p.includes('[1] Resposta verificada para "Como foi o ano de teste da CBS?"'));
  assert(p.includes('[2] Trecho de norma: Se informado grupo CBS'));
  assert(p.includes('1. Tela Tabela 2 > IBS/CBS: alíquotas e redução — Alíquota da CBS (%) (pCBS)'));
});

Deno.test('verificador: fator de porcentagem do material passa', () => {
  const p = 'PERGUNTA: ICMS-ST\n\nMATERIAL:\n[1] MVA de 40% sobre a base.';
  const r = { resposta: 'Multiplique a base por 1,4 (MVA de 40%).', passos: [], campos: [], cobertura: 'completa' as const };
  assertEquals(verificarResposta(r, p), null);
  assert(String(verificarResposta({ ...r, resposta: 'Multiplique a base por 1,7.' }, p)).startsWith('número fora do material'));
});

Deno.test('verificador: números do material passam, inventados não', () => {
  const p = montarPromptIA(material, campos, []);
  const ok = { resposta: 'Em 2026 a alíquota da CBS é 0,9%, compensada com PIS e Cofins.', passos: ['Informe a Alíquota da CBS (pCBS) com 0,90.'], campos: [1], cobertura: 'completa' as const };
  assertEquals(verificarResposta(ok, p), null);
  const inventado = { ...ok, resposta: 'Em 2027 a alíquota da CBS sobe para 8,7%.' };
  assert(String(verificarResposta(inventado, p)).startsWith('número fora do material'));
  // Enumeração pequena passa.
  assertEquals(verificarResposta({ ...ok, passos: ['Há 2 pontos a conferir na nota.'] }, p), null);
});

Deno.test('verificador: resposta não cita fonte', () => {
  const p = montarPromptIA(material, campos, []);
  const r = { resposta: 'Conforme a NT 2025.002, a alíquota da CBS em 2026 é 0,9%.', passos: [], campos: [], cobertura: 'completa' as const };
  assertEquals(verificarResposta(r, p), 'cita fonte');
  assertEquals(verificarResposta({ ...r, resposta: 'Pelo art. 346 a CBS de 2026 é 0,9%.' }, p), 'cita fonte');
});

Deno.test('lerRespostaIA tolera campos faltando e recusa JSON inválido', () => {
  assertEquals(lerRespostaIA('não é json'), null);
  const r = lerRespostaIA('{"resposta":" Sim. ","passos":["a", 3, " "],"campos":[1,"2"],"cobertura":"outra"}');
  assertEquals(r, {
    resposta: 'Sim.', passos: ['a'], campos: [1], cobertura: 'parcial',
    suporte: { cenario: 'solucao', erro: '', pergunta_triagem: '', causa_raiz: '', onde_ajustar: '', por_que_corrigir: '', como_resolver: [], preenchimento: [], resumo_tecnico: '', ponto_atencao: '', proximo_passo: '' },
  });
});

Deno.test('formato do Copiloto: cenário B lê a causa e os passos e confere os números', () => {
  const r = lerRespostaIA(JSON.stringify({
    resposta: 'O Valor a Receber passou do Valor Total.', passos: [], campos: [], cobertura: 'completa',
    cenario: 'solucao', erro: '', pergunta_triagem: '',
    causa_raiz: 'A SEFAZ exige Valor a Receber menor ou igual ao Valor Total.',
    como_resolver: ['Ajuste o Valor a Receber (vRec).', ''],
    preenchimento: [{ campo: 'Valor a Receber', instrucao: 'Ajuste para no máximo o Valor Total.' }, { campo: '', instrucao: 'x' }],
    ponto_atencao: '', proximo_passo: 'Quer que eu confira o total do XML?',
  }))!;
  assertEquals(r.suporte!.cenario, 'solucao');
  assertEquals(r.suporte!.como_resolver, ['Ajuste o Valor a Receber (vRec).']);
  assertEquals(r.suporte!.preenchimento, [{ campo: 'Valor a Receber', instrucao: 'Ajuste para no máximo o Valor Total.' }]);
  assertEquals(verificarResposta(r, 'material sem números'), null);
  r.suporte!.ponto_atencao = 'Retransmita em até 24 horas.';
  assertEquals(verificarResposta(r, 'material sem números'), 'número fora do material: 24');
});

Deno.test('formato do Copiloto: cenário A traz o erro e uma pergunta de triagem', () => {
  const r = lerRespostaIA(JSON.stringify({
    resposta: 'Já existe uma nota com esse número e série.', passos: [], campos: [], cobertura: 'completa',
    cenario: 'triagem', erro: 'Já existe uma nota com esse número e série.',
    pergunta_triagem: 'Você está reenviando uma nota que falhou ou emitindo uma nova?',
    causa_raiz: '', como_resolver: [], preenchimento: [], ponto_atencao: '', proximo_passo: '',
  }))!;
  assertEquals(r.suporte!.cenario, 'triagem');
  assertEquals(r.suporte!.pergunta_triagem, 'Você está reenviando uma nota que falhou ou emitindo uma nova?');
  assertEquals(r.suporte!.como_resolver, []);
});

Deno.test('formato do Copiloto: sem a marca do cenário, pergunta sem causa vira triagem', () => {
  const r = lerRespostaIA(JSON.stringify({ resposta: 'Erro de duplicidade na nota.', cobertura: 'parcial', pergunta_triagem: 'É reenvio?' }))!;
  assertEquals(r.suporte!.cenario, 'triagem');
});

Deno.test('prompt com conversa traz os turnos antes da mensagem atual', () => {
  const material = { pergunta: 'Reenviando uma nota que falhou', regrasDoCodigo: [], regrasPorTermo: [], regrasCavok: [], trechos: [], conversa: ['Cliente: Deu rejeição 539', 'Copiloto: É reenvio?'] };
  const p = montarPromptIA(material, [], []);
  assertEquals(p.indexOf('CONVERSA ATÉ AQUI') < p.indexOf('MENSAGEM ATUAL DO CLIENTE'), true);
  assertEquals(p.includes('Cliente: Deu rejeição 539'), true);
});

Deno.test('lerRespostaIA: cenário resumo traz o resumo técnico', () => {
  const r = lerRespostaIA(JSON.stringify({ resposta: 'Precisa do contador.', passos: [], campos: [], cobertura: 'parcial', cenario: 'resumo', resumo_tecnico: 'NFS-e ABRASF, município X, regime Simples. Falta confirmar o código de tributação.' }));
  assertEquals(r?.suporte?.cenario, 'resumo');
  assertEquals(r?.suporte?.resumo_tecnico.startsWith('NFS-e ABRASF'), true);
});

Deno.test('SUPORTE_REGRAS cobre o escopo (NFC-e fora) e o escalonamento', async () => {
  const { SUPORTE_REGRAS } = await import('./formato_suporte.ts');
  assertEquals(SUPORTE_REGRAS.includes('NFC-e (modelo 65) está fora do escopo'), true);
  assertEquals(SUPORTE_REGRAS.includes('depois de 3 trocas'), true);
});

// Exemplos de calibragem do Copiloto (NF-e 55, CT-e OS 67, NFS-e e triagem).
const exemplo = (o: Record<string, unknown>) => lerRespostaIA(JSON.stringify({ resposta: 'x', passos: [], campos: [], cobertura: 'completa', ...o }))!.suporte!;

Deno.test('exemplo NF-e 55: rejeição 694, solução com onde ajustar e por que corrigir', () => {
  const s = exemplo({
    cenario: 'solucao',
    causa_raiz: 'Em venda interestadual para consumidor final não contribuinte (<indIEDest> = 9, indicador da IE do destinatário), a SEFAZ exige os dados de ICMS interestadual de destino.',
    onde_ajustar: 'No CAVOK (ou no sistema integrado), revise o cadastro do destinatário (indicador de contribuinte e consumidor final) e a parametrização fiscal da operação.',
    por_que_corrigir: 'Sem o ajuste na origem do cálculo, a nota continua rejeitada e o faturamento fica travado.',
    proximo_passo: 'Quer colar as tags do destinatário e do imposto do XML para eu conferir?',
  });
  assertEquals(s.cenario, 'solucao');
  assertEquals(s.onde_ajustar.startsWith('No CAVOK'), true);
  assertEquals(s.por_que_corrigir.includes('faturamento'), true);
  assertEquals(s.como_resolver, []);
});

Deno.test('exemplo CT-e OS 67 e NFS-e: mesma estrutura de solução', () => {
  const cte = exemplo({ cenario: 'solucao', causa_raiz: 'O tomador do serviço (<toma>) precisa bater com a operação.', onde_ajustar: 'Verifique a seleção do tomador no lançamento do CT-e OS.', por_que_corrigir: 'Impede a autorização e pode gerar ICMS incorreto.', proximo_passo: 'Mande o trecho do tomador.' });
  const nfse = exemplo({ cenario: 'solucao', causa_raiz: 'A retenção de ISS (tpRetISSQN) depende do enquadramento e do local de incidência.', onde_ajustar: 'Confira o cadastro do serviço e o do tomador para o município de incidência.', por_que_corrigir: 'Evita nova rejeição e retenção indevida.', proximo_passo: 'É NFS-e Nacional ou ABRASF, e de qual município?' });
  for (const s of [cte, nfse]) {
    assertEquals(s.cenario, 'solucao');
    assertEquals(!!s.onde_ajustar && !!s.por_que_corrigir, true);
  }
});

Deno.test('exemplo de triagem: bloqueio e uma pergunta para apontar onde ajustar', () => {
  const s = exemplo({
    cenario: 'triagem',
    erro: 'O código de serviço informado não está sendo aceito pelas regras do município ou pelo enquadramento do emitente.',
    pergunta_triagem: 'A NFS-e é Padrão Nacional ou ABRASF (de qual município), e a informação vem do CAVOK ou de outro sistema integrado?',
  });
  assertEquals(s.cenario, 'triagem');
  assertEquals(s.onde_ajustar, '');
  assertEquals(s.pergunta_triagem.includes('CAVOK'), true);
});

Deno.test('regras do Copiloto: onde ajustar não inventa rótulo de tela e cita CAVOK ou sistema integrado', async () => {
  const { SUPORTE_REGRAS } = await import('./formato_suporte.ts');
  for (const trecho of ['"onde_ajustar"', '"por_que_corrigir"', 'sem inventar nome de tela', 'CAVOK ou do sistema integrado', 'Para confirmar', 'Campo único', 'JSON enviado pelo cliente', 'Triagem de serviço (NFS-e)', 'Padrão Nacional ou por layout ABRASF']) {
    assertEquals(SUPORTE_REGRAS.includes(trecho), true, trecho);
  }
});
