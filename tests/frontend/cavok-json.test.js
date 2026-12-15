// Mapeamento campo da tela do CAVOK ↔ chave do JSON da emissão (NF-e, NFS-e Nacional, CT-e OS).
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
  for (const c of mapa.campos) for (const k of c.json) if (k.includes('_')) assert.ok(r[k], k);
  for (const k of Object.keys(r)) assert.ok(!(k in xml.rotulos), k);
  assert.equal(r.forma_pagamento, 'Forma de Pagamento');
  assert.equal(r.cnpj_emitente, 'CNPJ da Sede');
});

const nfse = require(path.join(__dirname, '../../docs/data/cavok-nfse-json.json'));

test('NFS-e Nacional: o que vai no JSON, os blocos e o que fica de fora', () => {
  const por = Object.fromEntries(nfse.campos.map((c) => [c.campo, c]));
  for (const c of nfse.campos) {
    assert.equal(typeof c.enviado, 'boolean', c.campo);
    if (!c.enviado) assert.deepEqual(c.json, [], c.campo);
    for (const k of c.json) if (k.includes('_')) assert.ok(nfse.rotulos_json[k], k);
  }
  assert.equal(por.forma_pagamento.enviado, false);
  assert.equal(por.faturas.enviado, false);
  assert.equal(por.contas_pagar.enviado, false);
  assert.equal(por.valor_iss.enviado, false);
  assert.deepEqual(por.municipio_emissor.json, ['codigo_municipio_emissora']);
  assert.deepEqual(por.indicador_finalidade_emissao.json, ['finalidade_emissao']);
  assert.deepEqual(por.inscricao_imobiliaria_fiscal_imovel.json, ['inscricao_imobiliaria_imovel']);
  assert.ok(por.sede.json.includes('cnpj_prestador'));
  assert.ok(por.cliente.json.includes('cpf_tomador') && !por.cliente.json.includes('email_tomador'));
  assert.equal(nfse.rotulos_json.cnpj_tomador, 'CNPJ do Cliente (tomador)');
  assert.ok(!('forma_pagamento' in nfse.rotulos_json));
});

const cteos = require(path.join(__dirname, '../../docs/data/cavok-cteos-json.json'));

test('CT-e OS: o que vai no JSON, os blocos e o que fica de fora', () => {
  const por = Object.fromEntries(cteos.campos.map((c) => [c.campo, c]));
  for (const c of cteos.campos) {
    if (!c.enviado) assert.deepEqual(c.json, [], c.campo);
    for (const k of c.json) if (k.includes('_')) assert.ok(cteos.rotulos_json[k], k);
  }
  assert.deepEqual(por.municipio_inicio.json, ['codigo_municipio_inicio', 'municipio_inicio', 'uf_inicio']);
  assert.deepEqual(por.chave_cte_original.json, ['chave_cte_original_sub']);
  assert.deepEqual(por.percursos_veiculo.json, ['percursos']);
  assert.equal(por.numero_minuta.enviado, false);
  assert.equal(por.serie.enviado, false);
  assert.ok(por.sede.json.includes('cnpj_emitente'));
  assert.ok(por.tomador.json.includes('cpf_tomador'));
  assert.equal(cteos.rotulos_json.cnpj_tomador, 'CNPJ do Tomador');
  assert.equal(cteos.rotulos_json.uf_fim, 'UF (Município de Término)');
});

test('palavras comuns não viram nome de campo', () => {
  for (const m of [mapa, nfse, cteos]) for (const k of Object.keys(m.rotulos_json)) assert.ok(k.includes('_'), k);
});

const servico = require(path.join(__dirname, '../../docs/data/cavok-servico.json'));
const tabela2 = require(path.join(__dirname, '../../docs/data/cavok-tabela2.json'));

test('Serviço e Parametrização não têm JSON próprio, mas apontam para os campos que preenchem', () => {
  const nfsePor = Object.fromEntries(nfse.campos.map((c) => [c.campo, c]));
  assert.ok(nfsePor.codigo_tributacao_nacional_iss.vem_do_servico);
  const s = servico.campos.find((c) => c.campo === 'codigo_tributacao_nacional_iss');
  assert.deepEqual(s.usado_em.nfse, ['codigo_tributacao_nacional_iss']);
  assert.ok(!nfsePor.sede.vem_do_servico);
  const nfePor = Object.fromEntries(mapa.campos.map((c) => [c.campo, c]));
  assert.ok(nfePor.natureza_operacao.vem_da_parametrizacao);
  assert.ok(nfePor.obs_fisco.vem_da_parametrizacao);
  const principal = tabela2.blocos.find((b) => b.bloco === 'Campos principais');
  assert.deepEqual(principal.campos.find((c) => c.campo === 'obs_fisco').na_nfe.json, ['informacoes_adicionais_fisco']);
});
