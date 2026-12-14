import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { consultar, lerRespostaConsultor, type RespostaConsultorIA, SEM_SOLUCAO, verificarConsultor } from './consultor.ts';
import type { DepsConsultor } from './consultor_ferramentas.ts';

const fonteNt = { id: 'src-1', titulo: 'Nota Técnica 2025.002', codigo_documento: 'NT 2025.002', versao_documento: '1.30' };

const deps: DepsConsultor = {
  consultarRejeicao: (codigo) => Promise.resolve(codigo === '1037'
    ? { regras: [{ doc_type: 'nfe', mensagem_oficial: 'Rejeição: Alíquota da CBS inválida', descricao_regra: 'Em 2026 a alíquota da CBS deve ser 0,90%.', source: fonteNt }], error: null }
    : { regras: [], error: null }),
  buscarTrechos: () => Promise.resolve({ linhas: [], error: null }),
  validarXml: () => [{ error: 'não usado' }, 400],
};

const modelo = (r: RespostaConsultorIA | null, motivo?: string) => () => Promise.resolve({ resposta: r, modelo: 'teste:free', motivo });

Deno.test('sem base e sem web: erro sem chamar o modelo', async () => {
  let chamou = false;
  const r = await consultar('Qual a cor do DANFE?', '', '', deps, () => { chamou = true; return Promise.resolve({ resposta: null, modelo: null }); });
  assertEquals(chamou, false);
  assertEquals([r.erro, r.resposta, r.origem, r.web], [SEM_SOLUCAO, SEM_SOLUCAO, 'sem_solucao', false]);
  assertEquals(r.ferramentas.map((f) => f.ferramenta), ['buscar_normas', 'regras_por_termo', 'respostas_verificadas']);
});

const pagina = { titulo: 'Prazo de cancelamento da NF-e', url: 'https://www.exemplo.gov.br/nfe/cancelamento', trecho: 'O prazo para cancelar a NF-e é de 24 horas após a autorização, salvo regra estadual.' };

Deno.test('sem base: busca na web e responde citando a página', async () => {
  const comWeb: DepsConsultor = { ...deps, buscarWeb: () => Promise.resolve({ resultados: [pagina], error: null }) };
  const r = await consultar('Qual o prazo para cancelar a NF-e?', '', '', comWeb, modelo({
    resposta: 'O prazo é de 24 horas após a autorização.', passos: [], fontes: ['F1'], cobertura: 'completa',
  }));
  assertEquals([r.origem, r.web, r.erro], ['ia', true, undefined]);
  assertEquals(r.fontes, [{ id: 'F1', tipo: 'web', titulo: 'Prazo de cancelamento da NF-e (exemplo.gov.br)', url: pagina.url, trecho: pagina.trecho }]);
});

Deno.test('web sem páginas: erro', async () => {
  const comWeb: DepsConsultor = { ...deps, buscarWeb: () => Promise.resolve({ resultados: [], error: null }) };
  const r = await consultar('Qual a cor do DANFE?', '', '', comWeb, modelo(null));
  assertEquals([r.origem, r.web, r.erro], ['sem_solucao', true, SEM_SOLUCAO]);
});

Deno.test('modelo diz que a base não responde: vai à web e tenta de novo', async () => {
  const comWeb: DepsConsultor = { ...deps, buscarWeb: () => Promise.resolve({ resultados: [pagina], error: null }) };
  const respostas: RespostaConsultorIA[] = [
    { resposta: 'O material não trata do prazo.', passos: [], fontes: [], cobertura: 'sem_base' },
    { resposta: 'O prazo é de 24 horas.', passos: [], fontes: ['F2'], cobertura: 'completa' },
  ];
  const prompts: string[] = [];
  const r = await consultar('Rejeição 1037 e o prazo de cancelamento', '', '', comWeb, (p) => {
    prompts.push(p);
    return Promise.resolve({ resposta: respostas.shift()!, modelo: 'teste:free' });
  });
  assertEquals(prompts.length, 2);
  assert(prompts[1].includes('buscar_web'));
  assertEquals([r.origem, r.web, r.fontes.map((f) => f.tipo)], ['ia', true, ['web']]);
});

Deno.test('resposta do modelo sai com as fontes que ele usou', async () => {
  const r = await consultar('Rejeição 1037', '', '', deps, modelo({
    resposta: 'A alíquota da CBS em 2026 é 0,90%.', passos: ['Informe a Alíquota da CBS (pCBS) com 0,90.'], fontes: ['F1'], cobertura: 'completa',
  }));
  assertEquals(r.origem, 'ia');
  assertEquals(r.fontes.map((f) => [f.id, f.titulo]), [['F1', 'NT 2025.002 v1.30, regra da rejeição 1037']]);
  assertEquals(r.modelo, 'teste:free');
});

Deno.test('número inventado cai para o resumo das ferramentas', async () => {
  const r = await consultar('Rejeição 1037', '', '', deps, modelo({
    resposta: 'A alíquota da CBS é 8,7%.', passos: [], fontes: ['F1'], cobertura: 'completa',
  }));
  assertEquals(r.origem, 'base');
  assert(String(r.ia_motivo).startsWith('verificacao (número fora do material'));
  assert(r.resposta.includes('0,90%'));
  assertEquals(r.fontes.length, 1);
});

Deno.test('modelo fora do ar ou sem modelo: resumo com fontes', async () => {
  const a = await consultar('Rejeição 1037', '', '', deps, modelo(null, 'cota do provedor esgotada'));
  assertEquals([a.origem, a.ia_motivo], ['base', 'cota do provedor esgotada']);
  const b = await consultar('Rejeição 1037', '', '', deps, null);
  assertEquals([b.origem, b.ia_motivo], ['base', 'sem_modelo']);
});

Deno.test('modelo diz sem_base e não há web: erro', async () => {
  const r = await consultar('Rejeição 1037', '', '', deps, modelo({ resposta: 'O material não responde.', passos: [], fontes: [], cobertura: 'sem_base' }));
  assertEquals([r.origem, r.erro], ['sem_solucao', SEM_SOLUCAO]);
});

Deno.test('verificador: fonte inexistente, falta de fonte e NT no texto', () => {
  const p = 'PERGUNTA: x\n\nMATERIAL:\n[F1] 0,90%';
  const ok: RespostaConsultorIA = { resposta: 'A alíquota é 0,90% em vigor.', passos: [], fontes: ['F1'], cobertura: 'completa' };
  assertEquals(verificarConsultor(ok, p, ['F1']), null);
  assertEquals(verificarConsultor({ ...ok, fontes: ['F7'] }, p, ['F1']), 'fonte inexistente: F7');
  assertEquals(verificarConsultor({ ...ok, fontes: [] }, p, ['F1']), 'sem fonte');
  assertEquals(verificarConsultor({ ...ok, resposta: 'Conforme a NT 2025.002, é 0,90%.' }, p, ['F1']), 'cita fonte');
});

Deno.test('leitura tolera colchetes e caixa nos ids', () => {
  assertEquals(lerRespostaConsultor('{"resposta":"ok, resposta","fontes":["[f1]"," F2 "]}')?.fontes, ['F1', 'F2']);
  assertEquals(lerRespostaConsultor('não é json'), null);
});

Deno.test('campos do CAVOK saem da regra da rejeição e vão para o prompt', async () => {
  const d: DepsConsultor = {
    ...deps,
    consultarRejeicao: () => Promise.resolve({ regras: [{ doc_type: 'nfe', mensagem_oficial: 'Rejeição: Valor do ICMS difere do produto BC e Alíquota', descricao_regra: 'O valor do ICMS (vICMS) deve ser a base de cálculo (vBC) vezes a alíquota (pICMS).', source: fonteNt }], error: null }),
  };
  let prompt = '';
  const r = await consultar('Rejeição 528: Valor do ICMS difere do produto BC e Alíquota', '', 'nfe', d, (p) => {
    prompt = p;
    return Promise.resolve({ resposta: { resposta: 'O valor do ICMS tem de ser a base vezes a alíquota.', passos: [], fontes: ['F1'], cobertura: 'completa' }, modelo: 'm' });
  });
  const tags = r.campos.flatMap((c) => c.tags);
  assert(tags.some((t) => ['vICMS', 'vBC', 'pICMS'].includes(t)), JSON.stringify(tags));
  assert(prompt.includes('CAMPOS DO CAVOK:'));
});

Deno.test('forcarWeb: com base, a web entra já na primeira volta e o modelo vê as duas', async () => {
  let buscou = 0;
  let promptVisto = '';
  const comWeb: DepsConsultor = { ...deps, buscarWeb: () => { buscou++; return Promise.resolve({ resultados: [pagina], error: null }); } };
  const r = await consultar('O que é a rejeição 1037?', '', 'nfe', comWeb, (prompt) => {
    promptVisto = prompt;
    return Promise.resolve({ resposta: { resposta: 'A alíquota da CBS em 2026 deve ser 0,90%.', passos: [], fontes: ['F1'], cobertura: 'completa' }, modelo: 'teste:free' });
  }, { forcarWeb: true });
  assertEquals([buscou, r.origem, r.web], [1, 'ia', true]);
  assert(promptVisto.includes('exemplo.gov.br'));
  assert(promptVisto.includes('0,90%'));
});
