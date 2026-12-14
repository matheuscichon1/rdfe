import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  extractValidationRules,
  looksLikeHasCpf,
  type NtListing,
  parseFazendaPortalList,
  parseGovBrNfseList,
  parseNtTitle,
  parseSvrsMdfeList,
  selectVigentes,
  slugForStorage,
} from './nt_catalog.ts';

Deno.test('parseNtTitle: número, versão, data e tipo de documento', () => {
  const a = parseNtTitle('Nota Técnica 2025.002 v.1.61 - Publicada em 09/12/2026', 'nfe');
  assertEquals(a.codigo_documento, 'NT 2025.002');
  assertEquals(a.versao_documento, '1.61');
  assertEquals(a.data_publicacao, '2026-12-09');
  assertEquals(a.doc_types, ['nfe', 'nfce']);

  const b = parseNtTitle('Nota Técnica BP-e 2026.006 v1.00 - Publicada em 07/12/2026', 'cte');
  assertEquals(b.codigo_documento, 'NT 2026.006');
  assertEquals(b.versao_documento, '1.00');
  assertEquals(b.doc_types, ['bpe']);

  const c = parseNtTitle('Nota Técnica 2022.002 PAA', 'mdfe', 'NT2022.002_v1.02_PAA.pdf');
  assertEquals(c.versao_documento, '1.02');
  assertEquals(c.doc_types, ['mdfe']);
});

Deno.test('parseFazendaPortalList: seções vigente / não vigente', () => {
  const html = `<div id="conteudoDinamico"><p class="tituloSessao">Documentos vigentes</p><div class="indentacaoNormal">` +
    `<p><a target="_blank" href="exibirArquivo.aspx?conteudo=YtdheW9Fohk="><span class="tituloConteudo">Nota Técnica 2025.002 v.1.61 - Publicada em 09/12/2026 </span></a><br />Leiaute RTC<br /></p>` +
    `<p><a target="_blank" href="exibirArquivo.aspx?conteudo=abc="><span class="tituloConteudo">Manual de Orientação do Contribuinte</span></a><br />MOC<br /></p></div>` +
    `<p class="tituloSessao">Documentos não vigentes</p><div>` +
    `<p><a target="_blank" href="&#xD;&#xA;exibirArquivo.aspx?conteudo=old="><span class="tituloConteudo">Nota Técnica 2025.002 v.1.50 - Publicada em 01/06/2026</span></a><br />antiga<br /></p></div></div>`;
  const items = parseFazendaPortalList(html, 'nfe');
  assertEquals(items.length, 2); // o MOC não é NT
  assertEquals(items[0].url, 'https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=YtdheW9Fohk=');
  assertEquals(items[0].vigente, true);
  assertEquals(items[0].descricao, 'Leiaute RTC');
  assertEquals(items[1].vigente, false);
  assertEquals(items[1].url, 'https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=old=');
});

Deno.test('parseSvrsMdfeList: só arquivos do tipo 3 (Notas Técnicas)', () => {
  const art = (tipo: number, file: string, title: string) =>
    `<article class="conteudo-lista__item clearfix"><header><time class="conteudo-lista__item__datahora" datetime=" 07/12/2022">07/12/2022</time>` +
    `<h2><a href="#" onclick="download_arquivo_estatico('MDFE', ${tipo}, '${file}');">${title}</a></h2></header><p>Descrição ${tipo}</p></article>`;
  const html = art(3, 'NT2022.002_v1.02_PAA.pdf', 'Nota T&#233;cnica 2022.002 PAA') + art(1, 'MOC.pdf', 'Manual');
  const items = parseSvrsMdfeList(html);
  assertEquals(items.length, 1);
  assertEquals(items[0].titulo, 'Nota Técnica 2022.002 PAA v1.02');
  assertEquals(items[0].data_publicacao, '2022-12-07');
  assert(items[0].url.includes('tipoArquivo=3&nomeArquivo=NT2022.002_v1.02_PAA.pdf'));
});

Deno.test('selectVigentes: última versão, sem não vigentes e CT-e antigas', () => {
  const base = (o: Partial<NtListing>): NtListing => ({
    portal: 'nfe', url: 'u', titulo: 't', descricao: '', vigente: true, secao: null,
    codigo_documento: 'NT 2025.002', versao_documento: '1.0', data_publicacao: '2026-01-01', doc_types: ['nfe'], ...o,
  });
  const out = selectVigentes([
    base({ url: 'a', versao_documento: '1.50', data_publicacao: '2026-06-01' }),
    base({ url: 'b', versao_documento: '1.61', data_publicacao: '2026-12-09' }),
    base({ url: 'c', vigente: false, codigo_documento: 'NT 2019.001' }),
    base({ url: 'd', portal: 'cte', codigo_documento: 'NT 2015.001', doc_types: ['cte'], data_publicacao: '2015-03-01' }),
    base({ url: 'e', portal: 'cte', codigo_documento: 'NT 2024.001', doc_types: ['cte'], data_publicacao: '2024-03-01' }),
  ]);
  assertEquals(out.map((l) => l.url).sort(), ['b', 'e']);
});

Deno.test('extractValidationRules: leiaute NF-e com ID (UB56-10 → 1037)', () => {
  const text = [
    'Regra Modelo Regra de Validação Aplic. Msg Descrição Erro',
    'UB56-10 55/65 Alíquota da CBS (tag: pCBS) deve ser igual a 0,9% para',
    'documento com data de emissão no ano de 2025 e 2026.',
    'Página 120 / 300',
    'Art. 346 da LC 214/2025.',
    'Obrig. 1037 Rejeição: Alíquota da CBS inválida',
    '[nItem: 999]',
    'UB57-10 55/65 Valor da CBS difere do calculado Obrig. 1038 Rejeição: Valor da CBS difere do',
    'calculado [nItem: 999]',
  ].join('\n');
  const rules = extractValidationRules(text);
  assertEquals(rules.length, 2);
  assertEquals(rules[0].regra_validacao, 'UB56-10');
  assertEquals(rules[0].modelos, '55/65');
  assertEquals(rules[0].codigo_rejeicao, '1037');
  assertEquals(rules[0].aplicacao, 'Obrig.');
  assertEquals(rules[0].mensagem_oficial, 'Rejeição: Alíquota da CBS inválida [nItem: 999]');
  assert(rules[0].descricao_regra.includes('0,9%'));
  assert(!rules[0].descricao_regra.includes('Página'));
  assertEquals(rules[1].mensagem_oficial, 'Rejeição: Valor da CBS difere do calculado [nItem: 999]');
});

Deno.test('extractValidationRules: leiaute CT-e/BP-e sem ID', () => {
  const text = [
    'Validações do total líquido',
    'Regra de Validação Aplic. cStat Efeito Mensagem',
    'Total Líquido da Prestação sem tributos (tag: total\\vTPrestLiq) difere do',
    'somatório dos itens.',
    'Obrig.   1054 Rej. Rejeição: Total Líquido da prestação sem tributos',
    'difere do somatório dos itens',
    'Se informado grupo de Multa e Juros do CTe:',
    '- O CST do ICMS informado deverá ser 41',
    'Obrig.   1072 Rej.',
    'Rejeição: CTe de multa e juros não pode ser',
    'tributado pelo ICMS',
    '#  Campo Ele Pai Tipo Ocor. Tam. Descrição/Observação',
    'vTPrest E total N 1-1 13v2 Valor Total Obrig. 999',
    '# Regra de Validação Aplic cStat Efeito Mensagem',
    '01 Verificar se a UF da Chave de Acesso difere da UF do Web Service Obrig. 249 Rej. Rejeição: UF da Chave de',
    'Acesso diverge da UF',
    'autorizadora',
    '02 Verificar se BPe já está cancelado Facult. 218 Rej. Rejeição: BPe já está cancelado [dhCanc:',
    'AAAA-MM-DD]',
  ].join('\n');
  const rules = extractValidationRules(text);
  assertEquals(rules.map((r) => r.codigo_rejeicao), ['1054', '1072', '249', '218']);
  assertEquals(rules[0].regra_validacao, null);
  assertEquals(rules[0].mensagem_oficial, 'Rejeição: Total Líquido da prestação sem tributos difere do somatório dos itens');
  assert(rules[0].descricao_regra.startsWith('Total Líquido da Prestação'));
  assertEquals(rules[1].mensagem_oficial, 'Rejeição: CTe de multa e juros não pode ser tributado pelo ICMS');
  assert(rules[1].descricao_regra.includes('CST do ICMS'));
  assertEquals(rules[2].mensagem_oficial, 'Rejeição: UF da Chave de Acesso diverge da UF autorizadora');
  assertEquals(rules[2].descricao_regra, 'Verificar se a UF da Chave de Acesso difere da UF do Web Service');
  assertEquals(rules[3].aplicacao, 'Facult.');
  assertEquals(rules[3].mensagem_oficial, 'Rejeição: BPe já está cancelado [dhCanc: AAAA-MM-DD]');
});

Deno.test('extractValidationRules: texto corrido não vira regra', () => {
  assertEquals(extractValidationRules('A NF-e é obrigatória desde 2008.\nVer rejeição 1037 no anexo.'), []);
});

Deno.test('slugForStorage e looksLikeHasCpf', () => {
  const path = slugForStorage({ portal: 'nfe', codigo_documento: 'NT 2025.002', versao_documento: '1.61', titulo: 'x' }, 'abcdef0123456789');
  assertEquals(path, 'notas-tecnicas/nfe/NT_2025.002_v1.61_abcdef012345.pdf');
  assert(looksLikeHasCpf('CPF do emitente: 123.456.789-09'));
  assert(!looksLikeHasCpf('Rejeição: CPF do destinatário inválido'));
});

Deno.test('parseGovBrNfseList: NTs da NFS-e Nacional (RTC) com número, versão e data', () => {
  const html = `
    <a href="https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc/nt-009-se-cgnfse-v1-02.pdf" class="internal-link">Nota Técnica SE/CGNFS-e nº 009 versão 1.02 (23/10/2026)</a>
    <a href="https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc/nt-003-1-2-se-cgnfse-novo-layout-rtc.pdf">Nota Técnica SE/CGNFS-e nº 003</a>
    <a href="https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc/anexo-vii.pdf">AnexoVII-IndOp_IBSCBS</a>`;
  const items = parseGovBrNfseList(html);
  assertEquals(items.length, 2);
  assertEquals(items[0].codigo_documento, 'NT SE/CGNFS-e 009');
  assertEquals(items[0].versao_documento, '1.02');
  assertEquals(items[0].data_publicacao, '2026-10-23');
  assertEquals(items[0].doc_types, ['nfse']);
  assertEquals(items[1].codigo_documento, 'NT SE/CGNFS-e 003');
  assertEquals(items[1].versao_documento, '1.02');
  assertEquals(items[1].titulo, 'Nota Técnica SE/CGNFS-e nº 003 versão 1.2');
});
