import { assertEquals, assertExists } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { parseFocusMarkdown } from './markdown-parser.ts';

const FIXTURE_MDFE_BLOCKS = `
# emitente

Tag XML tpEmit

obrigatório

Tipo de Emitente

- **1**: Prestador de serviço de transporte
- **2**: Transportador de Carga Própria

# codigo_municipio_carregamento

Integer[7]Tag XML cMunCarrega

obrigatório

Código do Município de Carregamento

# uf_inicio

String[2]Tag XML UFIni

obrigatório

Sigla da UF de carregamento. Informar 'EX' para as operações com o exterior.

# valor_total_carga

Decimal[13.2]Tag XML vCarga

obrigatório

Valor total da carga / mercadorias transportadas
`;

const FIXTURE_GFM_TABLE = `
NFe/infNFe/dest
8 campos
| Campo | O que é | Ocorrência | Regras |
|---|---|---|---|
| ISUF | Inscrição na SUFRAMA (Obrigatório nas operações com as áreas com benefícios de incentivos fiscais sob controle da SUFRAMA) | Opcional, no máximo uma vez | 625 |
| xNome | Razão Social ou nome do destinatário | Opcional, no máximo uma vez | — |
| CRT | Código de Regime Tributário. Este campo será obrigatoriamente preenchido com valores de 1 a 3 | Obrigatório, uma vez | — |
`;

const FIXTURE_NO_FIELDS = `
---
title: NF-e (Modelo 55)
---

# NF-e (Modelo 55)

A Nota Fiscal eletrônica (NF-e) é o documento digital (XML) obrigatório para a circulação de mercadorias.

> 📘
> ### XML vs. DANFE
> O arquivo XML assinado digitalmente é a nota fiscal jurídica.

Updated about 1 month ago
`;

Deno.test('extrai campos do formato de blocos (MDF-e)', () => {
  const result = parseFocusMarkdown(FIXTURE_MDFE_BLOCKS);

  const codigoMunicipio = result.find((f) => f.focus_field_path === 'codigo_municipio_carregamento');
  assertExists(codigoMunicipio, 'deveria encontrar codigo_municipio_carregamento');
  assertEquals(codigoMunicipio!.xml_tag_equivalente, 'cMunCarrega');
  assertEquals(codigoMunicipio!.obrigatorio, true);

  const ufInicio = result.find((f) => f.focus_field_path === 'uf_inicio');
  assertExists(ufInicio);
  assertEquals(ufInicio!.xml_tag_equivalente, 'UFIni');

  const valorCarga = result.find((f) => f.focus_field_path === 'valor_total_carga');
  assertExists(valorCarga);
  assertEquals(valorCarga!.xml_tag_equivalente, 'vCarga');
});

Deno.test('extrai campos do formato de tabela GFM', () => {
  const result = parseFocusMarkdown(FIXTURE_GFM_TABLE);

  const isuf = result.find((f) => f.focus_field_path === 'ISUF');
  assertExists(isuf, 'deveria encontrar campo ISUF');
  assertEquals(isuf!.obrigatorio, false);
  assertEquals(isuf!.regras_relacionadas.includes('625'), true);

  const crt = result.find((f) => f.focus_field_path === 'CRT');
  assertExists(crt);
  assertEquals(crt!.obrigatorio, true);
});

Deno.test('página sem tabelas/campos retorna array vazio sem lançar erro', () => {
  const result = parseFocusMarkdown(FIXTURE_NO_FIELDS);
  assertEquals(Array.isArray(result), true);
  assertEquals(result.length, 0);
});

Deno.test('dedupe: mesma entrada em dois formatos mantém a versão mais completa', () => {
  const combined = FIXTURE_MDFE_BLOCKS + '\n\n' + `
| Campo | O que é | Ocorrência | Regras |
|---|---|---|---|
| uf_inicio | Sigla da UF | Obrigatório, uma vez | 410 |
`;
  const result = parseFocusMarkdown(combined);
  const matches = result.filter((f) => f.focus_field_path.toLowerCase() === 'uf_inicio');
  assertEquals(matches.length, 1);
});

Deno.test('regressão: regex de regras não deve capturar números soltos de descrição (ex: "100 notas")', () => {
  const fixtureComRuido = `
| Campo | O que é | Ocorrência | Regras |
|---|---|---|---|
| valor_total | Pacote com 100 notas inclusas no plano | Obrigatório, uma vez | — |
`;
  const result = parseFocusMarkdown(fixtureComRuido);
  const campo = result.find((f) => f.focus_field_path === 'valor_total');
  assertExists(campo);
  // "100" appears only in the free-text "O que é" column, never in "Regras" —
  // it must NOT leak into regras_relacionadas.
  assertEquals(campo!.regras_relacionadas.includes('100'), false);
  assertEquals(campo!.regras_relacionadas, []);
});

Deno.test('regressão: bloco de referência de campo não deve capturar números de especificação de tipo (ex: "Decimal[13.2]")', () => {
  const fixtureBlocoComEspecificacaoDeTipo = `
# valor_total_carga

Decimal[13.2]Tag XML vCarga

obrigatório

Valor total da carga / mercadorias transportadas
`;
  const result = parseFocusMarkdown(fixtureBlocoComEspecificacaoDeTipo);
  const campo = result.find((f) => f.focus_field_path === 'valor_total_carga');
  assertExists(campo);
  // "13" and "2" come from the "Decimal[13.2]" type annotation, not from a
  // rejection/rule code reference — must not leak into regras_relacionadas.
  assertEquals(campo!.regras_relacionadas, []);
});

Deno.test('bloco de referência de campo captura código de rejeição quando introduzido por palavra-chave', () => {
  const fixtureComRejeicao = `
# cfop

Tag XML CFOP

obrigatório

Este campo está relacionado à Rejeição 204: CFOP inválido para a operação.
`;
  const result = parseFocusMarkdown(fixtureComRejeicao);
  const campo = result.find((f) => f.focus_field_path === 'cfop');
  assertExists(campo);
  assertEquals(campo!.regras_relacionadas.includes('204'), true);
});
