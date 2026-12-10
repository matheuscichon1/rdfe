// Testes do núcleo fiscal: node --test tests/frontend/
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../../docs/fiscal-core.js');

test('CPF e CNPJ numérico', () => {
  assert.equal(F.validCpf('529.982.247-25'), true);
  assert.equal(F.validCpf('529.982.247-24'), false);
  assert.equal(F.validCpf('111.111.111-11'), false);
  assert.equal(F.validCnpj('11.222.333/0001-81'), true);
  assert.equal(F.validCnpj('11.222.333/0001-80'), false);
  assert.equal(F.validCnpj('00000000000000'), false);
});

test('CNPJ alfanumérico (exemplo da Receita Federal: 12.ABC.345/01DE-35)', () => {
  assert.equal(F.validCnpj('12.ABC.345/01DE-35'), true);
  assert.equal(F.validCnpj('12.ABC.345/01DE-36'), false);
});

test('IE: exemplos oficiais do SINTEGRA', () => {
  assert.equal(F.validIe('110.042.490.114', 'SP'), true);
  assert.equal(F.validIe('110.042.490.115', 'SP'), false);
  assert.equal(F.validIe('123.45678-50', 'PR'), true);
  assert.equal(F.validIe('123.45678-51', 'PR'), false);
  assert.equal(F.validIe('251.040.852', 'SC'), true);
  assert.equal(F.validIe('251.040.853', 'SC'), false);
  assert.equal(F.validIe('224/3658792', 'RS'), true);
  assert.equal(F.validIe('224/3658793', 'RS'), false);
  assert.equal(F.validIe('062.307.904/0081', 'MG'), true);
  assert.equal(F.validIe('062.307.904/0082', 'MG'), false);
  assert.equal(F.validIe('ISENTO', 'SP'), true);
  assert.equal(F.validIe('12345', 'BA'), null);
});

function chaveCom(prefix43) { return prefix43 + F.chaveDv(prefix43); }

test('Chave de acesso: DV módulo 11', () => {
  const base = '3523011122233300018155001000000123100000001';
  const ok = chaveCom(base);
  assert.equal(F.validChave(ok), true);
  const ruim = ok.slice(0, 43) + ((Number(ok[43]) + 1) % 10);
  assert.equal(F.validChave(ruim), false);
});

function xmlNota({ itens, total, ide = {}, emit = {}, dest = {}, chave }) {
  const ideF = { cUF: '35', mod: '55', serie: '1', nNF: '1231', tpNF: '1', idDest: '1', finNFe: '1', indFinal: '0', indPres: '1', ...ide };
  const det = itens.map((it, i) => `<det nItem="${i + 1}"><prod><CFOP>${it.cfop}</CFOP><NCM>${it.ncm || '84713012'}</NCM><qCom>${it.qCom}</qCom><vUnCom>${it.vUnCom}</vUnCom><vProd>${it.vProd}</vProd>${it.vFrete ? `<vFrete>${it.vFrete}</vFrete>` : ''}<indTot>1</indTot></prod><imposto><ICMS><ICMS${it.cst}><orig>0</orig><CST>${it.cst}</CST>${it.icms || ''}</ICMS${it.cst}></ICMS>${it.ipi || ''}</imposto></det>`).join('');
  const tot = Object.entries(total).map(([k, v]) => `<${k}>${v}</${k}>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe${chave || ''}" versao="4.00"><ide>${Object.entries(ideF).map(([k, v]) => `<${k}>${v}</${k}>`).join('')}<natOp>VENDA &amp; REVENDA</natOp></ide><emit><CNPJ>${emit.cnpj || '11222333000181'}</CNPJ><xNome>EMITENTE</xNome><enderEmit><UF>${emit.uf || 'SP'}</UF></enderEmit><IE>${emit.ie || '110042490114'}</IE><CRT>3</CRT></emit><dest><CNPJ>${dest.cnpj || '11444777000161'}</CNPJ><xNome>CLIENTE</xNome><enderDest><UF>${dest.uf || 'SP'}</UF></enderDest><indIEDest>${dest.indIEDest || '1'}</indIEDest>${dest.ie ? `<IE>${dest.ie}</IE>` : ''}</dest>${det}<total><ICMSTot>${tot}</ICMSTot></total><transp><modFrete>0</modFrete></transp></infNFe></NFe><protNFe><infProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe></nfeProc>`;
}

test('XML: leitura do modelo', () => {
  const xml = xmlNota({ itens: [{ cfop: '5102', qCom: '2.0000', vUnCom: '500.00', vProd: '1000.00', cst: '00', icms: '<vBC>1000.00</vBC><pICMS>18.00</pICMS><vICMS>180.00</vICMS>' }], total: { vBC: '1000.00', vICMS: '180.00', vProd: '1000.00', vNF: '1000.00' } });
  assert.equal(F.looksLikeNFeXml(xml), true);
  const m = F.modelFromXml(xml);
  assert.equal(m.ide.natOp, 'VENDA & REVENDA');
  assert.equal(m.emit.uf, 'SP');
  assert.equal(m.itens.length, 1);
  assert.equal(m.itens[0].icms.vICMS, 180);
  assert.equal(m.cStat, '100');
  assert.deepEqual(F.audit(m).map((f) => f.codigo), []);
  const focus = F.modelToFocus(m);
  assert.equal(focus.items[0].cfop, '5102');
  assert.equal(focus.uf_emitente, 'SP');
});

test('XML malformado gera erro legível', () => {
  assert.throws(() => F.modelFromXml('<nfeProc><NFe><infNFe></NFe></nfeProc>'), /XML malformado/);
});

test('Auditoria: 629, ICMS do item, totais 531/532/564 e vNF 610', () => {
  const xml = xmlNota({
    itens: [
      { cfop: '5102', qCom: '3', vUnCom: '100.00', vProd: '310.00', cst: '00', icms: '<vBC>310.00</vBC><pICMS>18.00</pICMS><vICMS>50.00</vICMS>' },
      { cfop: '5102', qCom: '1', vUnCom: '200.00', vProd: '200.00', cst: '00', icms: '<vBC>200.00</vBC><pICMS>18.00</pICMS><vICMS>36.00</vICMS>' }
    ],
    total: { vBC: '500.00', vICMS: '86.00', vProd: '500.00', vNF: '520.00' }
  });
  const codes = F.audit(F.modelFromXml(xml)).map((f) => f.codigo || f.campo);
  assert.ok(codes.includes('629'), codes);
  assert.ok(codes.includes('ICMS do item'), codes);
  assert.ok(codes.includes('531'), codes);
  assert.ok(codes.includes('564'), codes);
  assert.ok(codes.includes('610'), codes);
  assert.ok(!codes.includes('532'), codes);
});

test('Auditoria: ST com MVA e IPI', () => {
  // 1000 + IPI 100 = 1100 × 1,40 = 1540; ST = 1540 × 18% − 180 = 97,20
  const ipi = '<IPI><cEnq>999</cEnq><IPITrib><CST>50</CST><vBC>1000.00</vBC><pIPI>10.00</pIPI><vIPI>100.00</vIPI></IPITrib></IPI>';
  const ok = xmlNota({ itens: [{ cfop: '5401', qCom: '1', vUnCom: '1000', vProd: '1000.00', cst: '10', ipi, icms: '<vBC>1000.00</vBC><pICMS>18.00</pICMS><vICMS>180.00</vICMS><pMVAST>40.00</pMVAST><vBCST>1540.00</vBCST><pICMSST>18.00</pICMSST><vICMSST>97.20</vICMSST>' }], total: { vBC: '1000.00', vICMS: '180.00', vBCST: '1540.00', vST: '97.20', vProd: '1000.00', vIPI: '100.00', vNF: '1197.20' } });
  assert.deepEqual(F.audit(F.modelFromXml(ok)).map((f) => f.campo), []);
  const ruim = ok.replace('<vICMSST>97.20</vICMSST>', '<vICMSST>277.20</vICMSST>');
  assert.ok(F.audit(F.modelFromXml(ruim)).some((f) => f.campo === 'ICMS-ST do item'));
});

test('Operação: CFOP x idDest, UF e consumidor final', () => {
  const xml = xmlNota({ ide: { idDest: '1' }, dest: { uf: 'RJ', indIEDest: '1' }, itens: [{ cfop: '6102', qCom: '1', vUnCom: '10', vProd: '10.00', cst: '40' }], total: { vProd: '10.00', vNF: '10.00' } });
  const codes = F.audit(F.modelFromXml(xml)).map((f) => f.codigo);
  assert.ok(codes.includes('732'), codes);
  assert.ok(codes.includes('773'), codes);
  assert.ok(codes.includes('521'), codes);

  const saidaEntrada = xmlNota({ itens: [{ cfop: '1102', qCom: '1', vUnCom: '10', vProd: '10.00', cst: '40' }], total: {} });
  assert.ok(F.audit(F.modelFromXml(saidaEntrada)).some((f) => f.codigo === '518'));

  const naoContrib = xmlNota({ dest: { indIEDest: '9' }, itens: [{ cfop: '5102', qCom: '1', vUnCom: '10', vProd: '10.00', cst: '40' }], total: {} });
  assert.ok(F.audit(F.modelFromXml(naoContrib)).some((f) => f.codigo === '696'));

  const interSameUf = xmlNota({ ide: { idDest: '2' }, itens: [{ cfop: '6102', qCom: '1', vUnCom: '10', vProd: '10.00', cst: '40' }], total: {} });
  assert.ok(F.audit(F.modelFromXml(interSameUf)).some((f) => f.codigo === '523'));
});

test('Cadastro: CNPJ, IE e chave', () => {
  const base = '3523011122233300018155001000001231100000001';
  const chave = base + F.chaveDv(base);
  const okXml = xmlNota({ chave, itens: [{ cfop: '5102', qCom: '1', vUnCom: '10', vProd: '10.00', cst: '40' }], total: {} });
  assert.deepEqual(F.audit(F.modelFromXml(okXml)), []);

  const ruim = xmlNota({ chave: base + ((F.chaveDv(base) + 1) % 10), emit: { cnpj: '11222333000180', ie: '110042490115' }, dest: { cnpj: '11222333000180', ie: '123' }, itens: [{ cfop: '5102', qCom: '1', vUnCom: '10', vProd: '10.00', cst: '40' }], total: {} });
  const codes = F.audit(F.modelFromXml(ruim)).map((f) => f.codigo);
  ['207', '209', '208', '210', '220', '236', '502'].forEach((c) => assert.ok(codes.includes(c), `${c} em ${codes}`));
});

test('JSON Focus: mesmo resultado que o XML', () => {
  const focus = {
    natureza_operacao: 'Venda', tipo_documento: 1, local_destino: 1, finalidade_emissao: 1, consumidor_final: 0, presenca_comprador: 1,
    cnpj_emitente: '11222333000181', inscricao_estadual_emitente: '110042490114', uf_emitente: 'SP',
    cnpj_destinatario: '11444777000161', uf_destinatario: 'SP', indicador_inscricao_estadual_destinatario: 1,
    valor_produtos: 300, valor_total: 300,
    items: [{ cfop: '5102', codigo_ncm: '84713012', quantidade_comercial: 3, valor_unitario_comercial: 100, valor_bruto: 290, icms_situacao_tributaria: '00', icms_base_calculo: 290, icms_aliquota: 18, icms_valor: 52.2 }]
  };
  assert.equal(F.isFocusNfe(focus), true);
  const codes = F.audit(F.modelFromFocus(focus)).map((f) => f.codigo);
  assert.ok(codes.includes('629'));
  assert.ok(codes.includes('564'));
});

test('NFC-e: CFOP fora da lista (725) e regras conferidas', () => {
  const xml = xmlNota({ ide: { mod: '65', indFinal: '1' }, itens: [{ cfop: '5405', qCom: '1', vUnCom: '10', vProd: '10.00', cst: '60' }, { cfop: '5949', qCom: '1', vUnCom: '10', vProd: '10.00', cst: '40' }, { cfop: '5152', qCom: '1', vUnCom: '10', vProd: '10.00', cst: '40' }], total: { vProd: '30.00', vNF: '30.00' } });
  const { achados, conferidas } = F.auditDetalhado(F.modelFromXml(xml));
  assert.deepEqual(achados.map((f) => f.codigo), ['725']);
  const r725 = conferidas.find((c) => c.regra === 'I08-150');
  assert.equal(r725.status, 'erro');
  assert.equal(conferidas.find((c) => c.regra === 'W16-10').status, 'ok');
  assert.ok(!conferidas.some((c) => c.regra === 'I08-110'));
});

test('Importação: DI, IPI e II obrigatórios; exceções respeitadas', () => {
  const imp = xmlNota({ ide: { tpNF: '0', idDest: '3' }, dest: { uf: 'EX' }, itens: [{ cfop: '3102', qCom: '1', vUnCom: '10', vProd: '10.00', cst: '00' }, { cfop: '3949', qCom: '1', vUnCom: '10', vProd: '10.00', cst: '40' }], total: {} });
  const codes = F.audit(F.modelFromXml(imp)).map((f) => `${f.codigo}:${f.item || ''}`);
  ['525:1', '597:1', '599:1', '525:2', '597:2'].forEach((c) => assert.ok(codes.includes(c), `${c} em ${codes}`));
  assert.ok(!codes.includes('599:2'), 'CFOP 3949 é exceção da regra do II');
});

test('Lançamento de cupom (5929) exige documento referenciado', () => {
  const xml = xmlNota({ itens: [{ cfop: '5929', qCom: '1', vUnCom: '10', vProd: '10.00', cst: '40' }], total: {} });
  assert.ok(F.audit(F.modelFromXml(xml)).some((f) => f.regra === 'I08-184'));
  const comRef = xml.replace('<natOp>', '<NFref><refNFe>35261211222333000181650010000000011000000019</refNFe></NFref><natOp>');
  assert.ok(!F.audit(F.modelFromXml(comRef)).some((f) => f.regra === 'I08-184'));
});
