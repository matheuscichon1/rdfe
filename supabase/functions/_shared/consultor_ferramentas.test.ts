import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  buscarNoTavily,
  type DepsConsultor,
  executarFerramenta,
  lerChamadaDoModelo,
  materialDasFerramentas,
  planejarFerramentas,
  semBase,
} from './consultor_ferramentas.ts';

const fonteNt = { id: 'src-1', titulo: 'Nota Técnica 2025.002', codigo_documento: 'NT 2025.002', versao_documento: '1.30' };

const deps: DepsConsultor = {
  consultarRejeicao: (codigo) => Promise.resolve(codigo === '1037'
    ? { regras: [{ doc_type: 'nfe', mensagem_oficial: 'Rejeição: Alíquota da CBS inválida', descricao_regra: 'Em 2026 a alíquota da CBS deve ser 0,90%.', source: fonteNt }], error: null }
    : { regras: [], error: null }),
  buscarTrechos: (q) => Promise.resolve({
    linhas: /cbs/i.test(q)
      ? [{ passage_id: 1, source_id: 'src-1', pagina: 12, trecho: 'CBS 0,90%', texto: 'Se informado grupo CBS (gCBS), a alíquota de CBS deverá ser de 0,90 % em 2026.', score: 1, termos_encontrados: 2, termos_total: 2, titulo: fonteNt.titulo, codigo_documento: fonteNt.codigo_documento, versao_documento: '1.30', tipo_fonte: 'nt', doc_types: ['nfe'], data_publicacao: null, tem_arquivo: true }]
      : [],
    error: null,
  }),
  validarXml: (bruto) => {
    const { xml } = JSON.parse(bruto);
    if (!xml.includes('<NFe')) return [{ error: 'O XML não é de NF-e/NFC-e.' }, 400];
    return [{
      pode_transmitir: false,
      regras_conferidas: 42,
      proxima_rejeicao: { codigo: '1037', item: 1, campo: 'pCBS', mensagem: 'Alíquota da CBS inválida', informado: '1.00', esperado: '0.90' },
      pendencias: [],
      conferir: [],
      correcoes: [{ item: 1, campo: 'pCBS', tag: 'pCBS', de: '1.00', para: '0.90' }],
    }, 200];
  },
};

Deno.test('plano: código de rejeição, XML, conta e busca nas normas', () => {
  const plano = planejarFerramentas('Rejeição 1037 na nota, como calcula a CBS?', '<NFe><mod>55</mod></NFe>');
  assertEquals(plano.map((c) => c.nome), ['consultar_rejeicao', 'validar_xml', 'calcular_tributo', 'buscar_normas', 'regras_por_termo', 'respostas_verificadas']);
  assertEquals(plano[0].entrada, { codigo: '1037', doc_type: 'nfe' });
});

Deno.test('plano: pergunta conceitual só busca nas normas', () => {
  assertEquals(planejarFerramentas('O que é cClassTrib?').map((c) => c.nome), ['buscar_normas', 'regras_por_termo', 'respostas_verificadas']);
});

Deno.test('plano: XML de NFC-e e CT-e definem o tipo do documento', () => {
  assertEquals(planejarFerramentas('Rejeição 778', '<NFe><mod>65</mod></NFe>')[0].entrada.doc_type, 'nfce');
  assertEquals(planejarFerramentas('Rejeição 778', '<CTe></CTe>')[0].entrada.doc_type, 'cte');
});

Deno.test('rejeição: traz a regra oficial e cita a NT', async () => {
  const r = await executarFerramenta({ nome: 'consultar_rejeicao', entrada: { codigo: '1037', doc_type: 'nfe' } }, deps);
  assert(r.ok);
  const comFonte = { ...deps, consultarRejeicao: () => Promise.resolve({ regras: [{ mensagem_oficial: 'x', fonte: fonteNt }], error: null }) };
  assertEquals((await executarFerramenta({ nome: 'consultar_rejeicao', entrada: { codigo: '1037' } }, comFonte)).fontes[0].url, '/v1/sources/src-1/file');
  assert(r.resumo.includes('0,90%'));
  assertEquals(r.fontes, [{ tipo: 'regra_oficial', titulo: 'NT 2025.002 v1.30, regra da rejeição 1037', url: '/v1/sources/src-1/file' }]);
});

Deno.test('rejeição fora do catálogo não tem base', async () => {
  const r = await executarFerramenta({ nome: 'consultar_rejeicao', entrada: { codigo: '9999' } }, deps);
  assertEquals(r.ok, false);
  assertEquals(r.fontes, []);
});

Deno.test('normas: trecho vira fonte com página', async () => {
  const r = await executarFerramenta({ nome: 'buscar_normas', entrada: { consulta: 'alíquota da CBS' } }, deps);
  assert(r.ok);
  assertEquals(r.fontes[0].titulo, 'NT 2025.002 v1.30, p. 12');
});

Deno.test('validar_xml: próxima rejeição e correção, sem devolver o XML', async () => {
  const xml = '<NFe><CPF>12345678909</CPF></NFe>';
  const r = await executarFerramenta({ nome: 'validar_xml', entrada: { xml } }, deps);
  assert(r.ok);
  assert(r.resumo.includes('Próxima rejeição provável: rejeição 1037 | item 1 | pCBS'));
  assert(r.resumo.includes('Correção conhecida: pCBS, item 1, de 1.00 para 0.90'));
  assertEquals(r.entrada, { xml_bytes: xml.length });
  assert(!JSON.stringify(r).includes('12345678909'));
});

Deno.test('validar_xml: XML que não é NF-e falha sem lançar', async () => {
  const r = await executarFerramenta({ nome: 'validar_xml', entrada: { xml: '<x/>' } }, deps);
  assertEquals(r.ok, false);
  assertEquals(r.erro, 'O XML não é de NF-e/NFC-e.');
});

Deno.test('calcular_tributo: conta passo a passo com a calculadora', async () => {
  const r = await executarFerramenta({ nome: 'calcular_tributo', entrada: { pergunta: 'Como calcula o ICMS de uma venda de R$ 1.000 com 18%?' } }, deps);
  assert(r.ok);
  assertEquals(r.fontes[0].tipo, 'calculo');
});

Deno.test('ferramenta que lança vira erro', async () => {
  const quebrada = { ...deps, consultarRejeicao: () => Promise.reject(new Error('banco fora')) };
  const r = await executarFerramenta({ nome: 'consultar_rejeicao', entrada: { codigo: '1037' } }, quebrada);
  assertEquals(r.ok, false);
  assertEquals(r.erro, 'banco fora');
});

Deno.test('material numera as fontes sem repetir', async () => {
  const a = await executarFerramenta({ nome: 'consultar_rejeicao', entrada: { codigo: '1037' } }, deps);
  const b = await executarFerramenta({ nome: 'buscar_normas', entrada: { consulta: 'CBS' } }, deps);
  const c = await executarFerramenta({ nome: 'consultar_rejeicao', entrada: { codigo: '9999' } }, deps);
  const m = materialDasFerramentas([a, b, c, a]);
  assertEquals(m.fontes.map((f) => f.id), ['F1', 'F2']);
  assert(m.texto.startsWith('[F1] consultar_rejeicao:'));
  assert(m.texto.includes('[F2] buscar_normas:'));
  assert(!m.texto.includes('9999'));
  assertEquals(semBase([a, b]), false);
  assertEquals(semBase([c]), true);
  assertEquals(materialDasFerramentas([c]).texto, '(nenhuma ferramenta trouxe base)');
});

Deno.test('chamada do modelo: só ferramentas permitidas e entrada válida', () => {
  assertEquals(lerChamadaDoModelo('consultar_rejeicao', '{"codigo":"e0312"}'), { nome: 'consultar_rejeicao', entrada: { codigo: 'E0312', doc_type: '' } });
  assertEquals(lerChamadaDoModelo('buscar_normas', { consulta: 'prazo de cancelamento', doc_type: 'NFe' })?.entrada, { consulta: 'prazo de cancelamento', doc_type: 'nfe' });
  assertEquals(lerChamadaDoModelo('validar_xml', '{"xml":"<NFe/>"}'), null);
  assertEquals(lerChamadaDoModelo('consultar_rejeicao', '{"codigo":"12"}'), null);
  assertEquals(lerChamadaDoModelo('buscar_normas', 'não é json'), null);
});

Deno.test('regras por termo e respostas verificadas viram fontes', async () => {
  const d: DepsConsultor = {
    ...deps,
    buscarRegrasPorTermo: () => Promise.resolve({ regras: [{ codigo_rejeicao: '1037', mensagem_oficial: 'Alíquota da CBS inválida', descricao_regra: 'CBS 0,90% em 2026', source: fonteNt }], error: null }),
    buscarRespostasVerificadas: () => Promise.resolve({ respostas: [{ pergunta: 'Alíquota da CBS em 2026', resposta: 'É 0,9%, compensada com PIS e Cofins.' }], error: null }),
  };
  const a = await executarFerramenta({ nome: 'regras_por_termo', entrada: { consulta: 'alíquota CBS 2026' } }, d);
  assertEquals(a.fontes[0].titulo, 'NT 2025.002 v1.30, regra da rejeição 1037');
  assert(a.resumo.includes('Rejeição 1037: Alíquota da CBS inválida. CBS 0,90% em 2026'));
  const b = await executarFerramenta({ nome: 'respostas_verificadas', entrada: { consulta: 'CBS 2026' } }, d);
  assertEquals(b.fontes, [{ tipo: 'resposta_verificada', titulo: 'Resposta verificada pelo analista: "Alíquota da CBS em 2026"' }]);
  // Sem a dependência, a ferramenta só não traz base.
  assertEquals((await executarFerramenta({ nome: 'respostas_verificadas', entrada: { consulta: 'x' } }, deps)).ok, false);
});

Deno.test('Tavily: lê os resultados e trata erro sem lançar', async () => {
  const ok = await buscarNoTavily('tvly-x', 'prazo', (_u, init) => {
    assertEquals((init?.headers as Record<string, string>).authorization, 'Bearer tvly-x');
    return Promise.resolve(new Response(JSON.stringify({ results: [{ title: 'T', url: 'https://a.gov.br', content: 'texto' }] })));
  });
  assertEquals(ok, { resultados: [{ titulo: 'T', url: 'https://a.gov.br', trecho: 'texto' }], error: null });
  const erro = await buscarNoTavily('k', 'q', () => Promise.resolve(new Response('x', { status: 432 })));
  assertEquals(erro, { resultados: [], error: 'busca na web respondeu 432' });
  const fora = await buscarNoTavily('k', 'q', () => Promise.reject(new TypeError('rede')));
  assertEquals(fora.error, 'busca na web indisponível (TypeError)');
});

Deno.test('web: página curta ou sem link não vira fonte', async () => {
  const d: DepsConsultor = { ...deps, buscarWeb: () => Promise.resolve({ resultados: [
    { titulo: 'Curta', url: 'https://a.br', trecho: 'pouco' },
    { titulo: 'Sem link', url: 'ftp://a', trecho: 'x'.repeat(80) },
  ], error: null }) };
  assertEquals((await executarFerramenta({ nome: 'buscar_web', entrada: { consulta: 'q' } }, d)).ok, false);
  assertEquals((await executarFerramenta({ nome: 'buscar_web', entrada: { consulta: 'q' } }, deps)).erro, 'busca na web não configurada');
});
