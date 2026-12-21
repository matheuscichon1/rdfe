import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { aplicarNotas, expansaoDaBusca, lerNotas, lerReescrita, lerVerificacao, respostaFraca } from './rag_hibrido.ts';
import { lerConfigOllama, semSegredo, vetorParaTexto } from './ollama.ts';
import { filterRelevantPassages, type PassageRow } from './ask.ts';

Deno.test('reescrita: aceita só códigos que estão na pergunta', () => {
  const r = lerReescrita({ doc_type: 'NFE', codigos_rejeicao: ['778', '999'], tags_xml: ['NCM', 'x y'], termos: ['rejeição'] }, 'Rejeição 778 na nota');
  assertEquals(r, { docType: 'nfe', codigos: ['778'], tags: ['NCM'], termos: ['rejeição'] });
  assertEquals(lerReescrita(null, 'x'), null);
  assertEquals(lerReescrita({ doc_type: 'xpto' }, 'x')?.docType, null);
});

Deno.test('reescrita: expansão só traz o que a pessoa não escreveu', () => {
  const r = { docType: null, codigos: [], tags: ['NCM'], termos: ['rejeição', 'nota recusada'] };
  assertEquals(expansaoDaBusca(r, 'minha nota recusada pelo ncm'), 'rejeição');
  assertEquals(expansaoDaBusca(null, 'x'), '');
});

Deno.test('rerank: reordena, tira nota 0 e ignora resposta parcial', () => {
  const itens = ['a', 'b', 'c', 'd'];
  const notas = lerNotas({ notas: [{ i: 1, n: 1 }, { i: 2, n: 3 }, { i: 3, n: 0 }, { i: 4, n: 2 }, { i: 9, n: 3 }] }, 4);
  assertEquals(aplicarNotas(itens, notas), ['b', 'd', 'a']);
  assertEquals(aplicarNotas(itens, lerNotas({ notas: [{ i: 1, n: 0 }] }, 4)), itens);
  assertEquals(aplicarNotas(itens, lerNotas('lixo', 4)), itens);
});

Deno.test('verificação: conta afirmações e marca resposta fraca', () => {
  const v = lerVerificacao({ afirmacoes: [
    { texto: 'A', suportada: true }, { texto: 'B', suportada: false }, { texto: 'C', suportada: false }, { lixo: 1 },
  ] });
  assertEquals(v, { total: 3, suportadas: 1, semFonte: ['B', 'C'] });
  assert(respostaFraca(v));
  assert(!respostaFraca({ total: 2, suportadas: 1, semFonte: [] }));
  assert(!respostaFraca(null));
  assertEquals(lerVerificacao({}), null);
});

Deno.test('ollama: recusa http público e lê o token sem "Bearer"', () => {
  const env = (m: Record<string, string>) => (k: string) => m[k];
  assertEquals(lerConfigOllama(env({})), null);
  assertEquals(lerConfigOllama(env({ OLLAMA_URL: 'http://meu-servidor.com:11434' })), null);
  const c = lerConfigOllama(env({ OLLAMA_URL: 'https://ollama.exemplo.com/api/', OLLAMA_TOKEN: ' Bearer abc ' }));
  assertEquals(c?.url, 'https://ollama.exemplo.com');
  assertEquals(c?.token, 'abc');
  assertEquals(c?.modeloEmbed, 'bge-m3');
  assertEquals(lerConfigOllama(env({ OLLAMA_URL: 'http://localhost:11434' }))?.url, 'http://localhost:11434');
});

Deno.test('ollama: token nunca vai para o log', () => {
  const cfg = { url: 'https://x', token: 'segredo123', modeloEmbed: 'm', modeloAux: 'm' };
  const t = semSegredo('erro segredo123 Authorization: Bearer outro.token', cfg);
  assert(!t.includes('segredo123'));
  assert(!t.includes('outro.token'));
});

Deno.test('ollama: vetor em texto para o pgvector', () => {
  assertEquals(vetorParaTexto([0.1234567, NaN, 1]), '[0.123457,0,1]');
});

Deno.test('filtro semântico mantém a ordem e aceita trecho sem termo em comum', () => {
  const row = (id: number, texto: string, hits: number): PassageRow =>
    ({ passage_id: id, texto, trecho: texto, score: 0.01, termos_encontrados: hits, termos_total: 4 } as unknown as PassageRow);
  const rows = [row(1, 'sem termos', 0), row(2, 'outro', 1), row(3, 'cita 778 aqui', 0)];
  const out = filterRelevantPassages(rows, 6, ['778'], undefined, { semantico: true });
  assertEquals(out.map((r: any) => r.passage_id), [3, 1, 2]);
  // Sem a opção, o comportamento antigo (exige termos) continua.
  assertEquals(filterRelevantPassages(rows, 6, ['778']).map((r: any) => r.passage_id), [3]);
});

Deno.test('ollama: sem OLLAMA_URL reaproveita IA_API_URL do Ollama', () => {
  const env = (m: Record<string, string>) => (k: string) => m[k];
  const c = lerConfigOllama(env({ IA_API_URL: 'https://ollama.com/v1', IA_API_KEY: 'k1', IA_MODELO: 'gpt-oss:20b, outro' }));
  assertEquals(c, { url: 'https://ollama.com', token: 'k1', modeloEmbed: 'bge-m3', modeloAux: 'gpt-oss:20b' });
  assertEquals(lerConfigOllama(env({ IA_API_URL: 'https://api.groq.com/openai/v1', IA_MODELO: 'x' })), null);
});
