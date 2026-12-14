import { assertEquals, assert } from 'jsr:@std/assert@1';
import {
  codigoFromTitle,
  docTypeFromTitle,
  extractPistasErro,
  parseFocusCamposHtml,
  parseFocusMunicipios,
  parseSvrsClassificacao,
  parseSvrsLocais,
  parseOobjPost,
  parseWebmaniaArticle,
  parseWebmaniaCollection,
} from './fontes_referencia.ts';

// Trechos reais (encurtados) das páginas, como estavam em 14/12/2026.
const ROW = '<div class="flex justify-start items-start my-1 py-2 pl-3 text-xs flex-wrap rounded-sm bg-white even:bg-gray-100 odd:bg-gray-200">';
const campo = (nome: string, tipo: string, tag: string | null, flags: string, desc: string, filhos = '') =>
  `${ROW}${filhos ? '<input class="w-0 h-0 invisible peer" type="checkbox"/><label></label>' : '<div class="w-4 h-4 mr-2"></div>'}` +
  `<div class="flex flex-1 flex-wrap"><h1 class="font-bold mr-3">${nome}</h1><div class="whitespace-nowrap italic mr-3">` +
  (tipo ? `<span class="text-orange-600 pr-3">${tipo}</span>` : '') +
  (tag ? `<span class="">Tag XML <span class="text-green-600">${tag}</span></span>` : '') +
  `</div><div class="text-right flex-grow font-bold flex-shrink-0 pr-2">${flags}</div></div>` +
  `<div class="flex-grow pr-3 basis-full item_description"><p>${desc}</p></div>` +
  (filhos ? `<div class="overflow-hidden ml-[0.45rem] pl-4 basis-full folder">${filhos}</div>` : '') +
  '</div>';

const CAMPOS_HTML =
  '<div id="root">' +
  campo('natureza_operacao', 'String[1-60]', 'natOp', '<span class="text-black">obrigatório</span>', 'Descrição da natureza da operação.') +
  campo('tipo_nota_credito', '', 'tpNFCredito', '<span class="text-green-600 px-2">reforma tributária</span>',
    'Tipo de Nota de Crédito.</p><div class="mt-2"><ul><li><b>01</b>: Multa e juros </li><li><b>02</b>: Apropriação</li></ul></div><p>Ver rejeição 1001.') +
  campo('itens', 'Coleção[1-990]', null, '', 'Itens da nota.',
    campo('cfop', 'Integer[4]', 'CFOP', '<span class="text-black">obrigatório</span>', 'CFOP do produto.') +
    campo('valor_bruto', 'Decimal[13.2]', 'vProd', '', 'Valor bruto (até 100 notas).')) +
  campo('informacoes_adicionais_contribuinte', 'String[1-5000]', 'infCpl', '', 'Informações complementares.') +
  '</div>';

Deno.test('campos Focus: lê nome, tag, tipo, marcas e descrição com itens de lista', () => {
  const campos = parseFocusCamposHtml(CAMPOS_HTML);
  assertEquals(campos.map((c) => c.focus_field_path), [
    'natureza_operacao',
    'tipo_nota_credito',
    'itens',
    'itens[0].cfop',
    'itens[0].valor_bruto',
    'informacoes_adicionais_contribuinte',
  ]);
  const nat = campos[0];
  assertEquals(nat.xml_tag_equivalente, 'natOp');
  assertEquals(nat.tipo, 'String[1-60]');
  assert(nat.obrigatorio);
  assert(!nat.reforma_tributaria);
  const cred = campos[1];
  assert(cred.reforma_tributaria);
  assert(cred.descricao.includes('• 01 : Multa e juros') || cred.descricao.includes('• 01: Multa e juros'));
  assertEquals(cred.rejection_codes, ['1001']);
});

Deno.test('campos Focus: campo depois de uma coleção volta para a raiz', () => {
  const campos = parseFocusCamposHtml(CAMPOS_HTML);
  const cfop = campos.find((c) => c.focus_field_path === 'itens[0].cfop')!;
  assertEquals(cfop.xml_tag_equivalente, 'CFOP');
  assert(cfop.obrigatorio);
  assertEquals(campos.find((c) => c.xml_tag_equivalente === 'infCpl')!.focus_field_path, 'informacoes_adicionais_contribuinte');
});

Deno.test('campos Focus: número solto na descrição não vira código de rejeição', () => {
  const campos = parseFocusCamposHtml(CAMPOS_HTML);
  assertEquals(campos.find((c) => c.xml_tag_equivalente === 'vProd')!.rejection_codes, []);
});

Deno.test('campos Focus: página sem campos devolve lista vazia', () => {
  assertEquals(parseFocusCamposHtml('<html><body>Not found</body></html>'), []);
});

const ARTIGO_HTML = `<html><head><title>Rejeição 1001: NF-e com finalidade de débito ou crédito somente para IBS/CBS | Webmania® - Central de Ajuda</title></head>
<body><h1 class="t">Rejeição 1001: NF-e com finalidade de débito ou crédito somente para IBS/CBS</h1>
<article class="x"><div><p><b>Motivo: </b>Se a finalidade da NF-e for igual a crédito ou débito, tag: finNFe=5 ou 6 e informado os impostos ICMS tag: ICMS, a Sefaz retornará a rejeição 1001.</p></div>
<div><p> </p></div><div><p><b>Regra de Validação da Sefaz:</b></p></div><div><a href="x"><img src="y"/></a></div>
<div><p><b>Solução: </b>Ao emitir a NF-e deve ser avaliada a informação do campo Finalidade da NF-e.</p></div>
<div><p><b>Verifique abaixo como corrigir no emissor de Nota Fiscal Webmania:</b></p></div>
<div><p>Clientes Webmania não precisam se preocupar!</p></div>
<div><p><b>Fonte</b>: Nota Técnica 2025.002-RTC <a href="https://www.nfe.fazenda.gov.br/">NT 2025.002</a></p></div>
<div><p>Em caso de dúvidas, nosso suporte estará disponível.</p></div></article></body></html>`;

Deno.test('WebMania: artigo separa motivo, solução e fonte e descarta propaganda', () => {
  const a = parseWebmaniaArticle(ARTIGO_HTML)!;
  assertEquals(a.codigo_rejeicao, '1001');
  assertEquals(a.doc_type, 'nfe');
  assert(a.motivo!.startsWith('Se a finalidade da NF-e'));
  assertEquals(a.solucao, 'Ao emitir a NF-e deve ser avaliada a informação do campo Finalidade da NF-e.');
  assertEquals(a.referencia_normativa, 'Nota Técnica 2025.002-RTC NT 2025.002');
  assertEquals(a.regra, null);
  assertEquals(a.tags_xml, ['finNFe', 'ICMS']);
  assert(!JSON.stringify(a).includes('Clientes Webmania'));
});

Deno.test('WebMania: coleção lista só artigos de rejeição, sem repetir', () => {
  const html = `<a href="/pt-BR/articles/12681266-rejeicao-296-certificado"></a>
    <a href="https://ajuda.webmania.com.br/pt-BR/articles/12681266-rejeicao-296-certificado"></a>
    <a href="/pt-BR/articles/12681234-931-rejeicao-informado-codigo"></a>
    <a href="/pt-BR/articles/12681297-api-acesso-restrito"></a>`;
  const links = parseWebmaniaCollection(html);
  assertEquals(links.map((l) => l.slug), ['12681266-rejeicao-296-certificado', '12681234-931-rejeicao-informado-codigo']);
  assertEquals(links[0].url, 'https://ajuda.webmania.com.br/pt-BR/articles/12681266-rejeicao-296-certificado');
});

Deno.test('título: código e tipo de documento', () => {
  assertEquals(codigoFromTitle('Rejeição 597: CFOP de Importação'), '597');
  assertEquals(codigoFromTitle('931 - Rejeição: Informado código de benefício'), '931');
  assertEquals(codigoFromTitle('Erro 403 Forbidden'), null);
  assertEquals(docTypeFromTitle('Rejeição 704: NFC-e com data-hora de emissão atrasada'), 'nfce');
  assertEquals(docTypeFromTitle('Rejeição 597: CFOP de Importação'), null);
});

Deno.test('SVRS cClassTrib: lê o JSON embutido e os documentos em que vale', () => {
  const html = `<script>var dadosOriginais = [{"Cst":"000","NomeCst":"Tributação integral","ClassificacoesTributarias":[
    {"CodClassTrib":"000001","NomeClassTrib":"Situações tributadas integralmente pelo IBS e CBS.","NomeReduzido":"Integral",
     "PercRedIbs":0.0,"PercRedCbs":0.0,"TipoAliq":2,"DthIniVig":"2025-05-05T00:00:00","DthFimVig":null,"DthPublicacao":"2026-06-22T00:00:00",
     "TexUrlLegislacao":"https://www.planalto.gov.br/x","Cst":"000","IndNfe":true,"IndNfce":true,"IndNfse":false,
     "CstNavigation":{"Cst":"000"},"Anexos":[]}]},
    {"Cst":"200","NomeCst":"Alíquota reduzida","ClassificacoesTributarias":null}];
    var dadosFiltrados = [...dadosOriginais];</script>`;
  const rows = parseSvrsClassificacao(html);
  assertEquals(rows.length, 1);
  assertEquals(rows[0].cclasstrib, '000001');
  assertEquals(rows[0].cst, '000');
  assertEquals(rows[0].nome_cst, 'Tributação integral');
  assertEquals(rows[0].doc_types, ['nfe', 'nfce']);
  assertEquals(rows[0].inicio_vigencia, '2025-05-05');
  assertEquals(rows[0].fim_vigencia, null);
  assertEquals('CstNavigation' in rows[0].dados, false);
});

Deno.test('SVRS cClassTrib: página sem os dados lança erro claro', () => {
  let msg = '';
  try {
    parseSvrsClassificacao('<html></html>');
  } catch (e) {
    msg = (e as Error).message;
  }
  assert(msg.includes('dadosOriginais'));
});

Deno.test('SVRS locais de operação: lê a tabela e converte datas', () => {
  const html = `<table><tbody><tr><td>010101</td><td>Bem M&#243;vel Material</td><td>Inc. I</td>
    <td>Local da entrega</td><td>Estabelecimento do fornecedor</td><td>Presencial</td>
    <td>17/11/2025</td><td>17/11/2025</td><td>-</td></tr></tbody></table>`;
  assertEquals(parseSvrsLocais(html), [{
    codigo: '010101',
    nome: 'Bem Móvel Material',
    dispositivo_legal: 'Inc. I',
    local_operacao: 'Local da entrega',
    local_fornecedor: 'Estabelecimento do fornecedor',
    caracteristica_fornecedor: 'Presencial',
    data_publicacao: '2025-11-17',
    inicio_vigencia: '2025-11-17',
    fim_vigencia: null,
  }]);
});

Deno.test('Focus municípios: lê IBGE, UF, ambiente nacional e link do guia', () => {
  const html = `<table><thead><tr><th>Código IBGE</th></tr></thead><tbody>
    <tr><td class="small">1200104</td><td><a href="/guides/nfse/municipios-integrados/brasileia-ac/">Brasiléia</a></td><td>AC</td><td></td></tr>
    <tr><td class="small">1200138</td><td><a href="/guides/nfse/municipios-integrados/municipios-da-nfse-nacional/">Bujari</a></td><td>AC</td><td>aderente</td></tr>
    </tbody></table>`;
  const rows = parseFocusMunicipios(html);
  assertEquals(rows.length, 2);
  assertEquals(rows[0], {
    codigo_ibge: '1200104',
    municipio: 'Brasiléia',
    uf: 'AC',
    ambiente_nacional: null,
    url_guia: 'https://focusnfe.com.br/guides/nfse/municipios-integrados/brasileia-ac/',
  });
  assertEquals(rows[1].ambiente_nacional, 'aderente');
});

Deno.test('pistas do erro: tags, cClassTrib e código IBGE', () => {
  const p = extractPistasErro('Rejeição 1001: tag: finNFe inválida; cClassTrib 000001 não permitido; município 4106902 em <cMun>');
  assertEquals(p.tags_xml, ['finNFe', 'cMun']);
  assertEquals(p.cclasstrib, ['000001']);
  assertEquals(p.codigos_ibge, ['4106902']);
  assertEquals(p.cind_op, []);
});

Deno.test('pistas do erro: número solto não vira cClassTrib nem IBGE', () => {
  const p = extractPistasErro('Rejeição 778: NCM 22030000 informado inexistente (valor 1234567)');
  assertEquals(p.cclasstrib, []);
  assertEquals(p.codigos_ibge, []);
});

Deno.test('WebMania: artigo no formato antigo (sem "Motivo:", com "Correção Proposta")', () => {
  const html = `<h1>219 Rejeição: Circulação da NF-e verificada</h1><article>
    <p>Quando for solicitado um Cancelamento para uma NF-e já registrada em uma barreira fiscal, será retornado a rejeição <b>"219 - Circulação da NF-e verificada"</b></p>
    <p><b>Regra de Validação:</b></p>
    <p><b>Correção Proposta:</b>Entrar em contato com o Fisco e solicitar o cancelamento do Registro de Passagem.</p>
    <p>Regra disponível em:</p><li><p>Manual de Orientação ao Contribuinte (v. 6.00)</p></li></article>`;
  const a = parseWebmaniaArticle(html)!;
  assertEquals(a.codigo_rejeicao, '219');
  assert(a.motivo!.startsWith('Quando for solicitado um Cancelamento'));
  assertEquals(a.solucao, 'Entrar em contato com o Fisco e solicitar o cancelamento do Registro de Passagem.');
  assertEquals(a.referencia_normativa, 'Manual de Orientação ao Contribuinte (v. 6.00)');
});

Deno.test('parseOobjPost: seções novas (h2/h3 + tabela da regra) e antigas (<p><strong>)', () => {
  const novo = parseOobjPost({
    link: 'https://oobj.com.br/bc/rejeicao-835-como-resolver/',
    title: { rendered: 'Rejeição 835: Não informado número da receita do defensivo agrícola - Como resolver?' },
    content: { rendered: `<p>Ao emitir NF-e de defensivos é obrigatório informar a receita.</p>
      <h2>Regra de validação da SEFAZ</h2>
      <figure><table><tr><td><strong>Campo-Seq</strong></td><td>Modelo</td><td>Regra</td></tr>
      <tr><td>ZF02-10</td><td>55</td><td>Defensivo sem Receita</td></tr></table>
      <figcaption>Nota Técnica 2024.003</figcaption></figure>
      <h3>Exceções e observações</h3><ol><li>Só quando finNFe = 1.</li></ol>
      <h2>Como resolver a Rejeição 835</h2><ol><li>Insira o campo <strong>&lt;nReceituario></strong>.</li></ol>
      <h2>Exemplo</h2><p>não entra</p>` },
  })!;
  assertEquals(novo.codigo_rejeicao, '835');
  assertEquals(novo.doc_type, 'nfe');
  assertEquals(novo.titulo, 'Rejeição 835: Não informado número da receita do defensivo agrícola');
  assertEquals(novo.regra, 'ZF02-10 | 55 | Defensivo sem Receita');
  assertEquals(novo.referencia_normativa, 'Nota Técnica 2024.003');
  assert(novo.motivo!.includes('Só quando finNFe = 1.'));
  assert(novo.solucao!.includes('nReceituario'));
  assert(!JSON.stringify(novo).includes('não entra'));
  assert(novo.tags_xml.includes('nReceituario'));

  const antigo = parseOobjPost({
    link: 'https://oobj.com.br/bc/rejeicao-901-como-resolver/',
    title: { rendered: 'Rejeição 901: Valor do Desconto da Fatura maior - Como resolver?' },
    content: { rendered: `<p>Quando vDesc for maior que vOrig.</p>
      <p><strong><span style="color:#0196d8">Como resolver?</span></strong></p><p>Zere o desconto.</p>
      <p>Referências</p><ul><li>Nota Técnica 2016.002</li></ul>` },
  })!;
  assertEquals(antigo.solucao, 'Zere o desconto.');
  assertEquals(antigo.referencia_normativa, 'Nota Técnica 2016.002');
});
