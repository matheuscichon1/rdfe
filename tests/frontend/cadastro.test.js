// Testes da auditoria do cadastro de produtos: node --test tests/frontend/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../../docs/cadastro-core.js');
const F = require('../../docs/fiscal-core.js');

const dados = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, '../../docs/data', n), 'utf8'));
F.setTabelaCClassTrib(dados('cclasstrib.json'));
const TABELAS = { ncm: dados('ncm.json'), cest: dados('cest.json'), cclasstrib: F.tabela() };

const PLANILHA = [
  'Código;Descrição;NCM;CEST;Unidade;Unidade Tributável;CST IBS/CBS;cClassTrib',
  '1;Cerveja lata 350 ml;2203.00.00;03.021.03;UN;UN;000;000001',
  '2;Catalisador;38151210;01.001.00;UN;UN;000;000001',
  '3;Perfume;33030010;01.001.00;UN;UN;000;000001',
  '4;Produto sem NCM;;;UN;UN;000;000001',
  '5;NCM inventado;99999999;;CX;UN;000;000001',
  '6;Caixa com 12;22030000;;CX;UN;000;000001',
  '7;"Classe errada; com ponto e vírgula";22030000;;UN;UN;200;000001',
  '8;Sem classificação;22030000;;UN;UN;;'
].join('\n');

const achadosDe = (r, codigo) => r.produtos.find((p) => p.codigo === codigo).achados;

test('reconhece a planilha e as colunas pelo cabeçalho', () => {
  assert.equal(C.pareceCadastro(PLANILHA), true);
  assert.equal(C.pareceCadastro('Rejeição 778: Informado NCM inexistente'), false);
  assert.equal(C.pareceCadastro('{"ide":{}}'), false);
  const lido = C.lerCadastro(PLANILHA);
  assert.equal(lido.erro, null);
  assert.equal(lido.produtos.length, 8);
  assert.equal(lido.produtos[6].descricao, 'Classe errada; com ponto e vírgula');
  assert.equal(lido.produtos[0].linha, 2);
});

test('NCM: existe, vigente, com 8 dígitos', () => {
  const r = C.auditarCadastro(C.lerCadastro(PLANILHA), TABELAS);
  assert.deepEqual(achadosDe(r, '1').filter((a) => a.campo === 'NCM'), []);
  assert.match(achadosDe(r, '4')[0].mensagem, /sem NCM/);
  const inventado = achadosDe(r, '5').find((a) => a.campo === 'NCM');
  assert.equal(inventado.severidade, 'corrigir');
  assert.match(inventado.mensagem, /9999\.99\.99 não existe/);
});

test('CEST × NCM pela lista oficial', () => {
  const r = C.auditarCadastro(C.lerCadastro(PLANILHA), TABELAS);
  assert.deepEqual(achadosDe(r, '2').filter((a) => a.campo === 'CEST'), []);
  const perfume = achadosDe(r, '3').find((a) => a.campo === 'CEST');
  assert.equal(perfume.severidade, 'corrigir');
  assert.match(perfume.mensagem, /01\.001\.00/);
  assert.match(perfume.como_corrigir, /28\.001\.00/);
});

test('unidades diferentes pedem conferência do fator de conversão', () => {
  const r = C.auditarCadastro(C.lerCadastro(PLANILHA), TABELAS);
  const u = achadosDe(r, '6').find((a) => a.campo === 'Unidade tributável');
  assert.equal(u.severidade, 'conferir');
  assert.match(u.mensagem, /CX e unidade tributável UN/);
});

test('cClassTrib × CST e produto sem classificação', () => {
  const r = C.auditarCadastro(C.lerCadastro(PLANILHA), TABELAS);
  const errado = achadosDe(r, '7').find((a) => a.campo === 'cClassTrib');
  assert.equal(errado.severidade, 'corrigir');
  assert.match(errado.mensagem, /pertence ao CST 000, e o produto tem CST 200/);
  assert.equal(achadosDe(r, '8').find((a) => a.campo === 'cClassTrib').severidade, 'conferir');
  assert.deepEqual(achadosDe(r, '1'), []);
  assert.deepEqual(r.contagem, { corrigir: 4, conferir: 2, ok: 2 });
});

test('NCM da lista da ST sem CEST pede conferência e sugere o código', () => {
  const r = C.auditarCadastro(C.lerCadastro(PLANILHA), TABELAS);
  const semCest = achadosDe(r, '6').find((a) => a.campo === 'CEST');
  assert.equal(semCest.severidade, 'conferir');
  assert.match(semCest.mensagem, /03\.021\.00/);
});

test('avisa o que não deu para conferir quando falta coluna', () => {
  const r = C.auditarCadastro(C.lerCadastro('produto,ncm\nCerveja,22030000'), TABELAS);
  assert.equal(r.produtos[0].achados.length, 0);
  assert.equal(r.avisos.length, 3);
  assert.equal(C.lerCadastro('produto,preco\nCerveja,10').erro.includes('coluna NCM'), true);
});

test('aceita JSON com lista de produtos', () => {
  const json = JSON.stringify([{ codigo: 'A', ncm: '22030000', cest: '0300100' }]);
  assert.equal(C.pareceCadastro(json), true);
  const r = C.auditarCadastro(C.lerCadastro(json), TABELAS);
  assert.equal(r.total, 1);
});
