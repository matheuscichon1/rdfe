// Testes da correção de documentos: node --test tests/frontend/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../../docs/correcao-core.js');
const F = require('../../docs/fiscal-core.js');

const XML = fs.readFileSync(path.join(__dirname, 'fixtures', 'nfe-calc.xml'), 'utf8');

test('corrigirXml corrige item, totais e marca o efeito em cascata', () => {
  const r = C.corrigirXml(XML);
  assert.deepEqual(r.mudancas.map((m) => [m.campo, m.de, m.para, m.efeito]), [
    ['Valor do produto', '350.00', '360.00', false],
    ['Total dos produtos', '809.00', '819.00', true],
    ['Valor total da nota', '829.00', '819.00', false]
  ]);
  assert.match(r.xml, /<vNF>819\.00<\/vNF>/);
  assert.equal(F.audit(F.modelFromXml(r.xml)).filter((f) => f.severidade === 'corrigir').length, 0);
  assert.deepEqual(r.novosParaConferir.map((f) => f.campo), ['Base do ICMS']);
  assert.equal(r.assinaturaInvalida, false);
});

test('corrigirXml corrige o ICMS do item e o total do ICMS', () => {
  const xml = XML.replace('<vICMS>42.00</vICMS>', '<vICMS>40.00</vICMS>').replace('<vICMS>97.08</vICMS>', '<vICMS>95.08</vICMS>');
  const r = C.corrigirXml(xml);
  assert.ok(r.mudancas.some((m) => m.campo === 'ICMS do item' && m.item === 2 && m.para === '42.00'));
  assert.match(r.xml, /<ICMSTot><vBC>[^<]*<\/vBC><vICMS>97\.08<\/vICMS>/);
});

test('XML assinado: avisa que a assinatura deixa de valer', () => {
  const r = C.corrigirXml(XML.replace('</NFe>', '<Signature xmlns="http://www.w3.org/2000/09/xmldsig#"></Signature></NFe>'));
  assert.equal(r.assinaturaInvalida, true);
});

test('simular: próxima rejeição antes e aprovação depois', () => {
  assert.equal(C.simular(XML).proxima.codigo, '629');
  assert.equal(C.simular(C.corrigirXml(XML).xml).passaria, true);
});

test('roteiro por situação e prazo', () => {
  assert.match(C.roteiro({ situacao: 'rejeitada' }).titulo, /transmitir de novo/);
  assert.match(C.roteiro({ situacao: 'autorizada', horas: 5, tipoErro: 'cadastral' }).titulo, /Carta de Correção/);
  assert.match(C.roteiro({ situacao: 'autorizada', horas: 5, tipoErro: 'valor' }).titulo, /Cancelar/);
  assert.match(C.roteiro({ situacao: 'autorizada', horas: 30, tipoErro: 'valor', imposto: 'a_menor' }).titulo, /complementar/);
  assert.match(C.roteiro({ situacao: 'autorizada', horas: 30, tipoErro: 'valor', imposto: 'a_maior' }).titulo, /Devolução/);
  assert.match(C.roteiro({ situacao: 'autorizada', horas: 800, tipoErro: 'cadastral' }).alertas.join(' '), /720 horas/);
  assert.match(C.roteiro({ situacao: 'denegada' }).titulo, /denegada/);
  assert.match(C.roteiro({ situacao: 'numero_pulado' }).titulo, /Inutilizar/);
  assert.match(C.roteiro({ situacao: 'autorizada', horas: 1, modelo: '65' }).alertas.join(' '), /NFC-e/);
});

test('texto da CC-e: tamanho e caracteres', () => {
  assert.equal(C.textoCce(['curto']).valido, false);
  const ok = C.textoCce([{ campo: 'número do endereço', de: '10', para: '100' }]);
  assert.equal(ok.valido, true);
  assert.match(ok.texto, /leia-se: "100"/);
  assert.equal(C.textoCce(['x'.repeat(1200)]).valido, false);
  assert.equal(C.textoCce(['texto com <tag> proibida aqui']).valido, false);
});

test('complementar: diferença do imposto a menor', () => {
  const xml = XML.replace('<vICMS>42.00</vICMS>', '<vICMS>40.00</vICMS>');
  const c = C.complementar(xml);
  assert.equal(c.aplicavel, true);
  assert.equal(c.campos.finNFe, '2');
  assert.deepEqual(c.totais, { vICMS: 2 });
});

test('devolução: CFOP de entrada correspondente', () => {
  const d = C.devolucao(XML);
  assert.equal(d.campos.finNFe, '4');
  assert.deepEqual(d.itens.map((i) => i.cfopDevolucao), ['2202', '2202']);
});

test('origem no cadastro, lote agrupado e recorrência', () => {
  assert.equal(C.origemCadastro({ codigo: '778', campo: 'NCM', item: 1 }, { xml: XML }).cadastro, 'produto');
  assert.equal(C.origemCadastro({ codigo: '208', campo: 'CNPJ do destinatário' }).cadastro, 'cliente');
  const linha = (n) => ({ numero: n, result: { auditoria: { achados: [{ severidade: 'corrigir', codigo: '629', campo: 'Valor do produto' }] } } });
  const g = C.agruparLote([linha('1'), linha('2'), { numero: '3', result: { auditoria: { achados: [] } } }]);
  assert.equal(g.length, 1);
  assert.deepEqual(g[0].notas, ['1', '2']);
  const agora = Date.parse('2026-12-12T12:00:00Z');
  const h = [
    { created_at: '2026-12-11T10:00:00Z', resumo: { codigos_todos: ['539'] } },
    { created_at: '2026-12-10T10:00:00Z', resumo: { codigos: ['539'] } },
    { created_at: '2026-11-01T10:00:00Z', resumo: { codigos: ['539'] } }
  ];
  assert.equal(C.recorrencia(h, '539', { agora }), 2);
});

test('reforma: corrige CBS do item e os totais do grupo IBSCBSTot', () => {
  const ibs = (vcbs) => `<IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib><gIBSCBS><vBC>459.00</vBC><gIBSUF><pIBSUF>0.10</pIBSUF><vIBSUF>0.46</vIBSUF></gIBSUF><gIBSMun><pIBSMun>0.00</pIBSMun><vIBSMun>0.00</vIBSMun></gIBSMun><vIBS>0.46</vIBS><gCBS><pCBS>0.90</pCBS><vCBS>${vcbs}</vCBS></gCBS></gIBSCBS></IBSCBS>`;
  const tot = '<IBSCBSTot><vBCIBSCBS>459.00</vBCIBSCBS><gIBS><gIBSUF><vDif>0.00</vDif><vDevTrib>0.00</vDevTrib><vIBSUF>0.46</vIBSUF></gIBSUF><gIBSMun><vDif>0.00</vDif><vDevTrib>0.00</vDevTrib><vIBSMun>0.00</vIBSMun></gIBSMun><vIBS>0.46</vIBS><vCredPres>0.00</vCredPres><vCredPresCondSus>0.00</vCredPresCondSus></gIBS><gCBS><vDif>0.00</vDif><vDevTrib>0.00</vDevTrib><vCBS>4.00</vCBS><vCredPres>0.00</vCredPres><vCredPresCondSus>0.00</vCredPresCondSus></gCBS></IBSCBSTot>';
  const xml = C.corrigirXml(XML).xml
    .replace('</ICMS00></ICMS></imposto></det>', `</ICMS00></ICMS>${ibs('4.00')}</imposto></det>`)
    .replace('</ICMSTot>', `</ICMSTot>${tot}`);
  const antes = F.audit(F.modelFromXml(xml)).map((f) => f.campo);
  assert.ok(antes.includes('CBS do item'));
  const r = C.corrigirXml(xml);
  assert.deepEqual(r.mudancas.map((m) => [m.campo, m.para]), [['CBS do item', '4.13'], ['Total da CBS', '4.13']]);
  assert.match(r.xml, /<gCBS><vDif>0\.00<\/vDif><vDevTrib>0\.00<\/vDevTrib><vCBS>4\.13<\/vCBS>/);
});

test('CT-e: total da prestação × componentes e ICMS do frete', () => {
  const cte = '<cteProc><CTe><infCte Id="CTe1"><vPrest><vTPrest>1000.00</vTPrest><vRec>1000.00</vRec><Comp><xNome>FRETE</xNome><vComp>900.00</vComp></Comp><Comp><xNome>PEDAGIO</xNome><vComp>50.00</vComp></Comp></vPrest><imp><ICMS><ICMS00><CST>00</CST><vBC>1000.00</vBC><pICMS>12.00</pICMS><vICMS>100.00</vICMS></ICMS00></ICMS></imp></infCte></CTe></cteProc>';
  assert.equal(C.tipoOutroXml(cte), 'cte');
  const r = C.auditarOutro(cte);
  assert.deepEqual(r.achados.map((f) => [f.campo, f.esperado]), [['Valor total da prestação', 950], ['ICMS do frete', 120]]);
});

test('MDF-e: quantidade de documentos no total e roteiro de eventos', () => {
  const mdfe = '<MDFe><infMDFe><infDoc><infMunDescarga><infNFe><chNFe>1</chNFe></infNFe><infNFe><chNFe>2</chNFe></infNFe></infMunDescarga></infDoc><tot><qNFe>3</qNFe><vCarga>0.00</vCarga><qCarga>100.0000</qCarga></tot></infMDFe></MDFe>';
  const r = C.auditarOutro(mdfe);
  assert.equal(r.tipo, 'mdfe');
  assert.deepEqual(r.achados.map((f) => f.campo), ['Quantidade de NF-e', 'Valor da carga']);
  assert.match(C.roteiroMdfe('encerrar').passos[0], /110112/);
  assert.match(C.roteiroMdfe('condutor').passos[0], /110114/);
});
