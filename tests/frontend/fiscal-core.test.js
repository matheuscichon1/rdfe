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

const zlib = require('node:zlib');
function makeZip(files) {
  const parts = []; const central = []; let off = 0;
  files.forEach(({ nome, conteudo, deflate }) => {
    const name = Buffer.from(nome); const raw = Buffer.from(conteudo);
    const data = deflate ? zlib.deflateRawSync(raw) : raw;
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(deflate ? 8 : 0, 8);
    h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(name.length, 26);
    parts.push(h, name, data);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 6); c.writeUInt16LE(deflate ? 8 : 0, 10);
    c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(off, 42);
    central.push(c, name);
    off += 30 + name.length + data.length;
  });
  const cd = Buffer.concat(central);
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10);
  e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, e]);
}

test('ZIP: lê arquivos armazenados e comprimidos', async () => {
  const zip = makeZip([{ nome: 'a.xml', conteudo: '<x>á</x>' }, { nome: 'pasta/', conteudo: '' }, { nome: 'b.json', conteudo: '{"a":1}'.repeat(50), deflate: true }]);
  const arqs = await F.readZip(zip);
  assert.deepEqual(arqs.map((a) => a.nome), ['a.xml', 'b.json']);
  assert.equal(new TextDecoder().decode(arqs[0].bytes), '<x>á</x>');
  assert.equal(new TextDecoder().decode(arqs[1].bytes), '{"a":1}'.repeat(50));
  await assert.rejects(F.readZip(Buffer.from('não é zip')), /ZIP inválido/);
});

test('Retorno da SEFAZ: lote com nota rejeitada e evento', () => {
  const ret = '<retConsReciNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>1</tpAmb><cStat>104</cStat><xMotivo>Lote processado</xMotivo><protNFe><infProt><chNFe>3526</chNFe><cStat>539</cStat><xMotivo>Rejeição: Duplicidade de NF-e</xMotivo></infProt></protNFe></retConsReciNFe>';
  assert.equal(F.looksLikeRetorno(ret), true);
  const r = F.parseRetorno(ret);
  assert.deepEqual(r.itens.map((i) => [i.tipo, i.cStat, i.sucesso]), [['retConsReciNFe', '104', true], ['Nota', '539', false]]);
  const ev = '<procEventoNFe versao="1.00"><evento><infEvento><tpEvento>110111</tpEvento></infEvento></evento><retEvento versao="1.00"><infEvento><cStat>135</cStat><xMotivo>Evento registrado e vinculado a NF-e</xMotivo><tpEvento>110111</tpEvento><chNFe>35</chNFe></infEvento></retEvento></procEventoNFe>';
  const e = F.parseRetorno(ev);
  assert.equal(e.itens[0].evento, 'Cancelamento');
  assert.equal(e.itens[0].significado, 'Evento registrado e vinculado à NF-e');
  assert.equal(F.looksLikeRetorno(xmlNota({ itens: [], total: {} })), false);
});

test('Nota autorizada: prazos de cancelamento e CC-e', () => {
  const xml = xmlNota({ itens: [{ cfop: '5102', qCom: '1', vUnCom: '10', vProd: '10.00', cst: '40' }], total: {} }).replace('<cStat>100</cStat>', '<dhRecbto>2026-12-01T10:00:00-03:00</dhRecbto><cStat>100</cStat>');
  const m = F.modelFromXml(xml);
  const p = F.prazos(m, new Date('2026-12-01T20:00:00-03:00'));
  assert.equal(p.cancelamento.dentro, true);
  assert.equal(p.cancelamento.ate, '2026-12-02T13:00:00.000Z');
  assert.equal(p.cce.dentro, true);
  assert.equal(F.prazos(m, new Date('2027-01-05T00:00:00Z')).cce.dentro, false);
  assert.equal(F.cceInfo({ codigo: '629', campo: 'Valor do produto' }).pode, 'nao');
  assert.equal(F.cceInfo({ codigo: '208' }).pode, 'nao');
  assert.equal(F.cceInfo({ codigo: '732', campo: 'CFOP 6102' }).pode, 'depende');
  assert.equal(F.cceInfo({ codigo: '210', campo: 'IE do destinatário' }).pode, 'sim');
});

test('CSV com BOM e aspas', () => {
  const csv = F.toCsv([['a', 'b;c'], ['d"e', 1]]);
  assert.equal(csv, '﻿a;"b;c"\r\n"d""e";1');
});

const TABELA = JSON.parse(require('node:fs').readFileSync(__dirname + '/../../docs/data/cclasstrib.json', 'utf8'));

function xmlReforma({ cst = '000', cClassTrib = '000001', pCBS = '0.90', pIBSUF = '0.10', pIBSMun = '0.00', dhEmi = '2026-12-01T10:00:00-03:00', mod = '55', tpAmb = '1', red = '' }) {
  const vbc = 1000;
  const v = (p) => (vbc * Number(p) / 100).toFixed(2);
  const ibs = `<IBSCBS><CST>${cst}</CST><cClassTrib>${cClassTrib}</cClassTrib><gIBSCBS><vBC>${vbc}.00</vBC><gIBSUF><pIBSUF>${pIBSUF}</pIBSUF>${red}<vIBSUF>${v(pIBSUF)}</vIBSUF></gIBSUF><gIBSMun><pIBSMun>${pIBSMun}</pIBSMun><vIBSMun>${v(pIBSMun)}</vIBSMun></gIBSMun><gCBS><pCBS>${pCBS}</pCBS><vCBS>${v(pCBS)}</vCBS></gCBS></gIBSCBS></IBSCBS>`;
  return xmlNota({ ide: { mod, tpAmb, dhEmi, indFinal: mod === '65' ? '1' : '0' }, itens: [{ cfop: '5102', qCom: '1', vUnCom: '1000', vProd: '1000.00', cst: '40', ipi: ibs }], total: {} });
}

test('Reforma: tabela oficial carregada e busca', () => {
  F.setTabelaCClassTrib(TABELA);
  assert.ok(F.tabela().porCodigo.size > 100);
  assert.ok(F.buscarCClassTrib('000001').length >= 1);
  assert.ok(F.buscarCClassTrib('', { cst: '200' }).every((c) => c.cst === '200'));
  assert.ok(F.buscarCClassTrib('combustivel').length > 0);
});

test('Reforma: cClassTrib inexistente, incompatível com CST e com o modelo', () => {
  F.setTabelaCClassTrib(TABELA);
  const ok = F.audit(F.modelFromXml(xmlReforma({})));
  assert.deepEqual(ok.map((f) => f.codigo), []);
  assert.ok(F.audit(F.modelFromXml(xmlReforma({ cClassTrib: '999999' }))).some((f) => f.codigo === '1023'));
  const outroCst = TABELA.cClassTrib.find((c) => c.cst === '200');
  assert.ok(F.audit(F.modelFromXml(xmlReforma({ cst: '000', cClassTrib: outroCst.cClassTrib }))).some((f) => f.codigo === '1024'));
  const soNFe = TABELA.cClassTrib.find((c) => c.docs.includes('NFe') && !c.docs.includes('NFCe'));
  const r = F.audit(F.modelFromXml(xmlReforma({ cst: soNFe.cst, cClassTrib: soNFe.cClassTrib, mod: '65' }))).map((f) => f.codigo);
  assert.ok(r.includes('1025'), r);
});

test('Reforma: alíquotas de 2026 (1037, 1026, 1036) e homologação', () => {
  F.setTabelaCClassTrib(TABELA);
  const codes = F.audit(F.modelFromXml(xmlReforma({ pCBS: '1.00', pIBSUF: '0.05', pIBSMun: '0.05' }))).map((f) => f.codigo);
  ['1037', '1026', '1036'].forEach((c) => assert.ok(codes.includes(c), `${c} em ${codes}`));
  const hom = F.audit(F.modelFromXml(xmlReforma({ pIBSUF: '0.05', pIBSMun: '0.05', tpAmb: '2' }))).map((f) => f.codigo);
  assert.deepEqual(hom, []);
  const r2027 = F.audit(F.modelFromXml(xmlReforma({ dhEmi: '2027-03-01T10:00:00-03:00', pCBS: '8.70', pIBSUF: '0.10', pIBSMun: '0.05' }))).map((f) => f.codigo);
  assert.deepEqual(r2027, ['1026']);
});

test('Reforma: valor do IBS com redução usa a alíquota efetiva', () => {
  F.setTabelaCClassTrib(null);
  const xml = xmlReforma({}).replace('<vIBSUF>1.00</vIBSUF>', '<vIBSUF>0.40</vIBSUF>').replace('<pIBSUF>0.10</pIBSUF>', '<pIBSUF>0.10</pIBSUF><gRed><pRedAliq>60.00</pRedAliq><pAliqEfet>0.04</pAliqEfet></gRed>');
  assert.deepEqual(F.audit(F.modelFromXml(xml)).map((f) => f.campo), []);
});

test('Simulador da transição', () => {
  const s = F.simularTransicao({ valor: 1000, icms: 18, pisCofins: 9.25, refCBS: 8.8, refIBS: 17.7 });
  assert.equal(s.length, 8);
  assert.equal(s[0].ano, 2026); assert.equal(s[0].vCBS, 9); assert.equal(s[0].vIBS, 1); assert.equal(s[0].total, 272.5);
  assert.equal(s[1].vPisCofins, 0); assert.equal(s[1].vCBS, 87);
  assert.equal(s[3].vICMS, 162); assert.equal(s[3].vIBS, 17.7);
  assert.equal(s[7].vICMS, 0); assert.equal(s[7].total, 265);
});

test('robustez: entidade fora do Unicode, CSV com fórmula, simulador com negativos, -0', () => {
  assert.equal(F.parseXml('<a>&#x110000;&#65;</a>').children[0].text, '&#x110000;A');
  const csv = F.toCsv([['=HYPERLINK("http://x")', '+1', '-2', '@SUM(1)', '-3,5', 'normal']]);
  assert.equal(csv, '\uFEFF"\'=HYPERLINK(""http://x"")";\'+1;-2;\'@SUM(1);-3,5;normal');
  const s = F.simularTransicao({ valor: -100, icms: -5 });
  assert.ok(s.every((a) => a.total >= 0 && a.vICMS >= 0));
  assert.equal(F.simularTransicao({ valor: 1000, icms: 0 })[0].vICMS, 0);
  assert.equal(F.brl(-0.004), '0,00');
});

test('vNF (W16-10): exceções oficiais não geram falso 610', () => {
  const base = { cfop: '5102', qCom: '1', vUnCom: '1000', vProd: '1000.00', cst: '00', icms: '<vBC>1000.00</vBC><pICMS>18.00</pICMS><vICMS>180.00</vICMS>' };
  const tot = { vBC: '1000.00', vICMS: '180.00', vProd: '1000.00' };
  const auditar = (total) => F.audit(F.modelFromXml(xmlNota({ itens: [base], total: { ...tot, ...total } }))).map((f) => f.codigo);
  // ICMS monofásico retido entra no total
  assert.ok(!auditar({ vICMSMonoReten: '50.00', vNF: '1050.00' }).includes('610'));
  // desoneração não subtraída (indDeduzDeson = 0) e subtraída
  assert.ok(!auditar({ vICMSDeson: '30.00', vNF: '1000.00' }).includes('610'));
  assert.ok(!auditar({ vICMSDeson: '30.00', vNF: '970.00' }).includes('610'));
  // total errado de verdade continua acusando
  assert.ok(auditar({ vNF: '1100.00' }).includes('610'));
  assert.ok(auditar({ vICMSDeson: '30.00', vNF: '940.00' }).includes('610'));
});

test('Importação: sem falso alerta de base do ICMS nem de vNF', () => {
  // Base da importação = (valor aduaneiro + II + IPI + PIS + COFINS + despesas) / (1 − alíquota)
  const imp = xmlNota({ ide: { tpNF: '0', idDest: '3' }, dest: { uf: 'EX' }, itens: [{ cfop: '3102', qCom: '1', vUnCom: '1000', vProd: '1000.00', cst: '00', icms: '<vBC>1560.98</vBC><pICMS>18.00</pICMS><vICMS>280.98</vICMS>' }], total: { vBC: '1560.98', vICMS: '280.98', vProd: '1000.00', vII: '140.00', vNF: '9999.00' } });
  const fs = F.audit(F.modelFromXml(imp));
  assert.ok(!fs.some((f) => f.campo === 'Base do ICMS'), JSON.stringify(fs.map((f) => f.campo)));
  assert.ok(!fs.some((f) => f.codigo === '610'));
});

test('ZIP: tamanho declarado falso não estoura o limite; diretório truncado dá erro legível', async () => {
  const zip = makeZip([{ nome: 'grande.xml', conteudo: 'a'.repeat(5 * 1024 * 1024), deflate: true }]);
  // Mente o tamanho descomprimido no diretório central (offset 24 de cada entrada).
  const cd = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  zip.writeUInt32LE(10, cd + 24);
  await assert.rejects(F.readZip(zip, { maxBytes: 1024 * 1024 }), /passa de 1 MB/);
  const ok = makeZip([{ nome: 'a.xml', conteudo: '<x/>' }]);
  ok.writeUInt32LE(999999, ok.length - 6);
  await assert.rejects(F.readZip(ok), /corrompido/);
});

test('XML aninhado demais dá erro legível', () => {
  assert.throws(() => F.modelFromXml('<a>'.repeat(5000) + '</a>'.repeat(5000)), /aninhamento profundo/);
});

test('Alíquota interna por UF: pede conferência só em operação interna, CST 00, UF da tabela', () => {
  const tabela = JSON.parse(require('node:fs').readFileSync(__dirname + '/../../docs/data/uf.json', 'utf8'));
  const nota = (uf, aliq, extra = {}) => ({
    natureza_operacao: 'Venda', tipo_documento: 1, local_destino: 1, finalidade_emissao: 1, consumidor_final: 0, presenca_comprador: 1,
    cnpj_emitente: '11222333000181', uf_emitente: uf, cnpj_destinatario: '11444777000161', uf_destinatario: uf,
    indicador_inscricao_estadual_destinatario: 1, valor_produtos: 100, valor_total: 100,
    items: [{ cfop: '5102', codigo_ncm: '84713012', quantidade_comercial: 1, valor_unitario_comercial: 100, valor_bruto: 100,
      icms_situacao_tributaria: '00', icms_base_calculo: 100, icms_aliquota: aliq, icms_valor: aliq, ...extra }],
  });
  const aliqAchados = (n) => F.audit(F.modelFromFocus(n)).filter((f) => f.campo === 'Alíquota do ICMS');
  F.setTabelaUf(null);
  assert.equal(aliqAchados(nota('MG', 12)).length, 0, 'sem tabela não confere');
  F.setTabelaUf(tabela);
  try {
    const mg = aliqAchados(nota('MG', 12));
    assert.equal(mg.length, 1);
    assert.equal(mg[0].severidade, 'conferir');
    assert.equal(mg[0].esperado, tabela.ufs.MG.aliquota_interna);
    assert.match(mg[0].mensagem, /alíquota geral é 18%/);
    assert.equal(aliqAchados(nota('MG', 18)).length, 0);
    assert.equal(aliqAchados(nota('SC', 17)).length, 0);
    assert.equal(aliqAchados(nota('SC', 18)).length, 1);
    assert.equal(aliqAchados(nota('XX', 12)).length, 0, 'UF fora da tabela não é conferida');
    const inter = { ...nota('MG', 12), local_destino: 2, uf_destinatario: 'SP' };
    inter.items[0].cfop = '6102';
    assert.equal(aliqAchados(inter).length, 0, 'interestadual não usa a alíquota interna');
    assert.equal(aliqAchados(nota('MG', 12, { icms_situacao_tributaria: '20', icms_reducao_base_calculo: 33.33 })).length, 0, 'CST 20 não é conferido');
  } finally {
    F.setTabelaUf(null);
  }
});

test('Tabela por UF: cada alíquota tem trecho oficial que a contém', () => {
  const tabela = JSON.parse(require('node:fs').readFileSync(__dirname + '/../../docs/data/uf.json', 'utf8'));
  assert.ok(Object.keys(tabela.ufs).length >= 1);
  for (const [uf, u] of Object.entries(tabela.ufs)) {
    assert.match(uf, /^[A-Z]{2}$/);
    assert.match(u.url, /^https:\/\/[^/]+\.gov\.br\//, uf);
    assert.ok(u.trecho.includes(`${u.aliquota_interna}%`), `${uf}: o trecho precisa conter a alíquota`);
  }
  assert.equal(tabela.prazo_cancelamento_nfe.horas, 24);
  assert.match(tabela.prazo_cancelamento_nfe.trecho, /24 horas/);
});
