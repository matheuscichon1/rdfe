// Mapeamento campo da tela de NF-e do CAVOK ↔ chave do JSON da emissão.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const mapa = require(path.join(__dirname, '../../docs/data/cavok-nfe-json.json'));
const xml = require(path.join(__dirname, '../../docs/data/cavok-campos.json'));

test('cada campo da tela de NF-e diz se vai no JSON e em qual chave', () => {
  for (const c of mapa.campos) {
    assert.equal(typeof c.enviado, 'boolean', c.campo);
    assert.ok(c.rotulo, c.campo);
    if (!c.enviado) assert.deepEqual(c.json, [], c.campo);
    else if (c.bloco !== 'destinatario') assert.ok(c.json.length, c.campo);
  }
});

test('o mapeamento enviado pelo time está todo no arquivo', () => {
  const por = Object.fromEntries(mapa.campos.map((c) => [c.campo, c]));
  assert.deepEqual(por.forma_pagamento.json, ['forma_pagamento']);
  assert.equal(por.forma_pagamento_titulo.enviado, false);
  assert.deepEqual(por.valor_outras.json, ['valor_outras_despesas']);
  assert.deepEqual(por.obs_fisco.json, ['informacoes_adicionais_fisco']);
  assert.deepEqual(por.discriminar_impostos.json, ['discrimina_impostos']);
  assert.equal(por.cfop.enviado, false);
  assert.equal(por.serie.enviado, false);
  assert.ok(por.sede.json.includes('cnpj_emitente'));
  assert.ok(por.transportador.json.includes('cpf_transportador'));
  assert.ok(!por.transportador.json.includes('ou'));
});

test('toda chave enviada tem um nome do CAVOK e não colide com as tags do XML', () => {
  const r = mapa.rotulos_json;
  for (const c of mapa.campos) for (const k of c.json) assert.ok(r[k], k);
  for (const k of Object.keys(r)) assert.ok(!(k in xml.rotulos), k);
  assert.equal(r.forma_pagamento, 'Forma de Pagamento');
  assert.equal(r.cnpj_emitente, 'CNPJ da Sede');
});
