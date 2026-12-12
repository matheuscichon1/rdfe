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
