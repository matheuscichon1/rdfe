import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { consultar, lerRespostaConsultor, NAO_SEI, type RespostaConsultorIA, verificarConsultor } from './consultor.ts';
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

Deno.test('sem base: responde "não sei" sem chamar o modelo', async () => {
  let chamou = false;
  const r = await consultar('Qual a cor do DANFE?', '', '', deps, () => { chamou = true; return Promise.resolve({ resposta: null, modelo: null }); });
  assertEquals(chamou, false);
  assertEquals(r.resposta, NAO_SEI);
  assertEquals(r.origem, 'sem_base');
  assertEquals(r.ferramentas.map((f) => f.ferramenta), ['buscar_normas', 'regras_por_termo', 'respostas_verificadas']);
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

Deno.test('modelo que diz sem_base vira "não sei"', async () => {
  const r = await consultar('Rejeição 1037', '', '', deps, modelo({ resposta: 'Não sei: a base não traz isso.', passos: [], fontes: [], cobertura: 'sem_base' }));
  assertEquals([r.origem, r.resposta], ['sem_base', NAO_SEI]);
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
