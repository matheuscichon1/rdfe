import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { camposAfetados, comNomesAmigaveis, fraseBoa, montarResumo, semReferencias, termosParaBusca, fraseBoaApoio, duvidaQueResponde } from './resumo_base.ts';

const regra1037 = {
  codigo_rejeicao: '1037',
  mensagem_oficial: 'Rejeição: Alíquota da CBS inválida [nItem: 999]',
  descricao_regra: 'Alíquota da CBS (tag: pCBS) deve ser igual a 0,9% para documento com data de emissão no ano de 2026. Exceção 1: Se o cClassTrib possuir indicador de Tributação Regular, o pCBS deve ser igual a zero. Exceção 2: Não se aplica quando finNFe = 5 (nota de crédito).',
};

Deno.test('resumo: abre com a regra do código, sem citar NT, MOC ou id do leiaute', () => {
  const r = montarResumo({ pergunta: 'Rejeição 1037', regrasDoCodigo: [regra1037], regrasPorTermo: [], regrasCavok: [], trechos: ['Conforme a NT 2025.002 v1.61, a alíquota da CBS (id:UB56) é de 0,9% em 2026 para todos os documentos emitidos.'] });
  assert(r[0].startsWith('A rejeição 1037 (Alíquota da CBS inválida) ocorre quando: Alíquota da CBS (pCBS) deve ser igual a 0,9%'), r[0]);
  // Nenhuma tag sozinha: sempre "Nome amigável (tag)".
  assert(r.some((f) => f.includes('Classificação Tributária do IBS/CBS (cClassTrib)')), r.join(' | '));
  for (const f of r) assert(!/(?<!\()\b(?:cClassTrib|finNFe)\b(?!\))/.test(f), f);
  for (const f of r) {
    assert(!/\bNT\b|Nota Técnica|MOC|id:|nItem/.test(f), f);
  }
});

Deno.test('campos: condição principal é "afetado", exceção é "possível"', () => {
  const c = camposAfetados({ pergunta: 'Rejeição 1037', regrasDoCodigo: [regra1037], regrasPorTermo: [], regrasCavok: [], trechos: [] });
  const grau = (campo: string) => c.find((x) => x.campo === campo)?.grau;
  assertEquals(grau('IBS/CBS: alíquotas e redução'), 'afetado');
  assertEquals(grau('Finalidade'), 'possivel');
  assertEquals(c.find((x) => x.campo === 'IBS/CBS: alíquotas e redução')?.rota, '/cvk/contabil/tabela2/');
});

Deno.test('campos: trechos sozinhos nunca dão "afetado"; sigla curta só conta como tag', () => {
  const trechos = ['O grupo ICMSUFDest e o vICMSUFDest seguem a partilha.', 'Valor vICMSUFDest calculado na UF de destino.', 'Ver Anexo II, item DI.', 'Anexo II do convênio DI.'];
  const c = camposAfetados({ pergunta: 'como preencher', regrasDoCodigo: [], regrasPorTermo: [], regrasCavok: [], trechos });
  assertEquals(c.find((x) => x.campo === 'ICMS/Total UF Destino')?.grau, 'possivel');
  assert(!c.some((x) => x.grau === 'afetado'));
  assert(!c.some((x) => x.tela === 'documentoimportacao'), 'II/DI de "Anexo II" não é tag');
});

Deno.test('campos: pergunta e catálogo CAVOK apontam campo direto', () => {
  const c = camposAfetados({ pergunta: 'Preciso do cBenef para isenção no PR', regrasDoCodigo: [], regrasPorTermo: [], regrasCavok: [{ forte: true, screen_key: 'cliente', field_label: 'Insc. Suframa' }, { forte: false, screen_key: 'mdfe', field_label: 'UF Fim' }], trechos: [] });
  assertEquals(c.find((x) => x.campo === 'Código de Benefício Fiscal')?.grau, 'afetado');
  assertEquals(c.find((x) => x.campo === 'Insc. Suframa')?.grau, 'afetado');
  assert(c.find((x) => x.campo === 'UF Fim')?.grau !== 'afetado', 'regra que casou só por um termo não vira causa');
});

Deno.test('filtros de texto', () => {
  assert(!fraseBoa('ALÍQUOTA DA CBS INVÁLIDA SE INFORMADO O GRUPO DE TRIBUTAÇÃO'));
  assert(!fraseBoa('Alíquota da CBS inválida 11 Se informado gIBSCBS o valor deve conferir Obrig. 318 Rej.'));
  assert(fraseBoa('A base de cálculo do ICMS inclui o frete, o seguro e as demais despesas cobradas do destinatário.'));
  assertEquals(semReferencias('Rejeição: Total da NF difere (id:W16) [nItem: 3], conforme a NT 2025.002 v1.61.'), 'Total da NF difere.');
  assertEquals(termosParaBusca('Como funciona o cálculo da base simples do ICMS?'), ['cálculo', 'simples', 'base', 'icms']);
});

Deno.test('nome amigável com a tag entre parênteses', () => {
  assertEquals(comNomesAmigaveis('Se o pCBS for zero, o pCBS some.'), 'Se Alíquota da CBS (pCBS) for zero, Alíquota da CBS some.');
  assertEquals(comNomesAmigaveis('Alíquota da CBS (pCBS) já vem certa.'), 'Alíquota da CBS (pCBS) já vem certa.');
  assertEquals(comNomesAmigaveis('Confira o CFOP e o vICMSUFDest.'), 'Confira o CFOP e DIFAL da UF de destino (vICMSUFDest).');
  const c = camposAfetados({ pergunta: 'qual o valor do pCBS?', regrasDoCodigo: [], regrasPorTermo: [], regrasCavok: [], trechos: [] });
  const item = c.find((x) => x.campo === 'IBS/CBS: alíquotas e redução')?.itens[0];
  assertEquals(item, { tag: 'pCBS', rotulo: 'Alíquota da CBS (%)' });
});

Deno.test('nome amigável: palavra repetida e lixo de caminho do grupo', () => {
  assertEquals(comNomesAmigaveis('Se informado grupo gIBSCBS, confira o campo pCBS.'), 'Se informado Grupo do IBS/CBS (gIBSCBS), confira o campo Alíquota da CBS (pCBS).');
  assertEquals(semReferencias('Se informado gIBSCBS (id: UB12, grupo: imposto/IBSCBS/gIBSCBS) e tpEnteGov.'), 'Se informado gIBSCBS e tpEnteGov.');
});

Deno.test('nomes amigáveis: contração segue o gênero do nome', () => {
  const t = comNomesAmigaveis('O cClassTrib pertence ao CST 000; valor do vICMS e da vBC.');
  assertEquals(t.includes('pertence à Situação Tributária (CST) 000'), true, t);
  assertEquals(t.includes('valor do Valor do ICMS (vICMS)'), true, t);
  assertEquals(t.includes('da Base de cálculo do ICMS (vBC)') || t.includes('da Base'), true, t);
});

Deno.test('dúvida publicada que responde a pergunta entra inteira no topo do resumo', () => {
  const r = montarResumo({
    pergunta: 'Qual alíquota de ICMS para laje treliçada em São Paulo?',
    regrasDoCodigo: [], regrasPorTermo: [], regrasCavok: [], trechos: [],
    duvidas: [
      { pergunta: 'Laje treliçada tem alíquota de 12% de ICMS nas operações internas em SP?', resposta: 'Só se o produto atender, ao mesmo tempo, à descrição e ao NCM previstos. Se não atender aos dois, aplica-se em regra a alíquota interna geral de 18%.', rank: 0.41 },
      { pergunta: 'Posto pode creditar ICMS por perdas?', resposta: 'Não. No regime monofásico do ICMS não se autoriza crédito por perdas físicas de combustíveis.', rank: 0.1 },
    ],
  });
  assertEquals(r[0].startsWith('Só se o produto atender'), true, r.join(' | '));
  assertEquals(r.some((l) => l.includes('18%')), true, r.join(' | '));
  assertEquals(r.some((l) => /monofásico/.test(l)), false, r.join(' | '));
});

Deno.test('frase de apoio recusa linha de tabela colada do PDF', () => {
  const ruins = [
    'ISENTO com Inscrição Estadual I15 Rejeitar quando informado tomador como Contribuinte Isento de Inscrição Estadual (indIEToma=2) em UF que não permite esta situação.',
    'E16a-35 55 Informado destinatário como Contribuinte Isento de Inscrição Estadual (indIEDest=2) em UF que não permite esta situação nas operações internas.',
    'Total de IBS difere do calculado 023 Se informado grupo CBS (gCBS): A alíquota de CBS deverá ser 0,90 % para documento com data de emissão no ano de 2026.',
    'Percentual de redução de alíquota da CBS.',
  ];
  ruins.forEach((f) => assertEquals(fraseBoaApoio(f), false, f));
  assertEquals(fraseBoaApoio('Rejeitar quando o destinatário for contribuinte isento em UF que não permite esta situação nas operações internas.'), true);
  assertEquals(fraseBoaApoio('A mera inscrição estadual não implica, por si só, a condição de contribuinte do imposto.'), true);
});

Deno.test('trechos e regras extras do código também recusam linha de tabela', () => {
  const trechos = [
    'IE do tomador isento deve ser preenchida com “ISENTO” G014 Rejeitar quando informado tomador como Contribuinte Isento de Inscrição Estadual (indIEToma=2) em UF que não permite esta situação, conforme abaixo.',
    'Msg Descrição Erro E16a-30 55 Informado destinatário como Contribuinte Isento de Inscrição Estadual (indIEDest=2) em UF que não permite esta situação nas operações internas e interestaduais.',
  ];
  trechos.forEach((t) => assertEquals(fraseBoa(t), false, t));
  const r = montarResumo({
    pergunta: 'Rejeição 1037: Alíquota da CBS inválida',
    regrasDoCodigo: [
      { codigo_rejeicao: '1037', mensagem_oficial: 'Alíquota da CBS inválida', descricao_regra: 'Alíquota da CBS (pCBS) deve ser igual a 0,9% para documento com data de emissão em 2026. Exceção 1: Se cClassTrib possuir indicador de tributação regular, pCBS deve ser igual a zero.' },
      { codigo_rejeicao: '1037', mensagem_oficial: 'Alíquota da CBS inválida', descricao_regra: 'Regra da CBS. Total de IBS difere do calculado 023 Se informado grupo CBS (gCBS): a alíquota de CBS deverá ser 0,90 % em 2026. Percentual de redução de alíquota da CBS.' },
    ],
    regrasPorTermo: [], regrasCavok: [], trechos: [],
  } as any);
  assertEquals(r.some((l) => /calculado 023|^Percentual de redução/.test(l)), false, r.join(' | '));
  assertEquals(r.some((l) => /^Exceção 1/.test(l)), true, r.join(' | '));
});

Deno.test('descrição de campo sem verbo não entra no resumo', () => {
  assertEquals(fraseBoa('Percentual de redução de alíquota da CBS do item tributado.'), false);
  assertEquals(fraseBoa('A alíquota da CBS deve ser de 0,9% em 2026 para documentos emitidos.'), true);
});

Deno.test('dúvida só abre o resumo quando trata da mesma pergunta', () => {
  const d = (pergunta: string) => ({ pergunta, resposta: 'Resposta gravada pelo analista com tamanho suficiente para o teste.', rank: 0.4 });
  const st = d('O contribuinte substituído pode excluir o ICMS-ST da base de cálculo do PIS e da Cofins?');
  const transf = d('Como emitir a NF-e na transferência, entre estabelecimentos do mesmo titular, de mercadoria destinada à exportação?');
  const laje = d('Laje treliçada tem alíquota de 12% de ICMS nas operações internas em SP?');
  // Nota alta na busca, assunto diferente: recusa.
  assertEquals(duvidaQueResponde('Quando destacar o FCP na NF-e?', [transf]), null);
  assertEquals(duvidaQueResponde('Rejeição 806: Operação com ICMS-ST sem CEST', [st]), null);
  assertEquals(duvidaQueResponde('Como funciona o cálculo da base simples do ICMS?', [st]), null);
  // Mesma pergunta com outras palavras e estado por extenso: aceita.
  assertEquals(duvidaQueResponde('O ICMS-ST entra na base do PIS e da Cofins?', [st]), st);
  assertEquals(duvidaQueResponde('Qual alíquota de ICMS para laje treliçada em São Paulo?', [laje]), laje);
  // Outro estado: recusa.
  assertEquals(duvidaQueResponde('Qual alíquota de ICMS para laje treliçada em Minas Gerais?', [laje]), null);
});
