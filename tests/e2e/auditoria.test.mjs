// Auditoria automática do front (revisor e painel), em desktop e celular.
//
//   npm i --no-save playwright@1.63.0 && npx playwright install chromium
//   node --test tests/e2e/auditoria.test.mjs  (CI: job front de .github/workflows/auditoria.yml)
//
// Serve docs/ num servidor local e simula o Supabase: login, histórico, papéis,
// RPCs e a api-v1 (com respostas fixas em fixtures/). Nada sai para a
// produção. Falha se aparecer erro de JavaScript, a página estourar a largura,
// o aviso (toast) cobrir o botão principal, ou a resposta ficar espremida no
// celular. As capturas ficam em tests/e2e/capturas/ (o CI guarda como artefato).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
// require resolve também um Playwright instalado de forma global (NODE_PATH).
const { chromium } = createRequire(import.meta.url)('playwright');

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const DOCS = path.resolve(AQUI, '../../docs');
const CAPTURAS = path.join(AQUI, 'capturas');
const fixture = (n) => JSON.parse(fs.readFileSync(path.join(AQUI, 'fixtures', n), 'utf8'));

const TELAS = {
  desktop: { viewport: { width: 1366, height: 820 } },
  celular: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true },
};
// Mínimos de área visível da resposta (px). Abaixo disso, ler no celular vira
// rolar dentro de uma fresta.
const MIN_RESPOSTA = { desktop: 450, celular: 430, teclado: 120 };
const MAX_TOPO_CELULAR = 72;

// ---------- Servidor estático de docs/ ----------
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm', '.xsd': 'application/xml', '.pdf': 'application/pdf' };
let servidor; let BASE;
function servir(req, res) {
  const url = new URL(req.url, 'http://x');
  let arq = path.normalize(path.join(DOCS, decodeURIComponent(url.pathname)));
  if (!arq.startsWith(DOCS)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(arq) && fs.statSync(arq).isDirectory()) arq = path.join(arq, 'index.html');
  if (!fs.existsSync(arq)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TIPOS[path.extname(arq)] || 'application/octet-stream' });
  fs.createReadStream(arq).pipe(res);
}

// ---------- Supabase simulado ----------
const agora = Date.now();
const diasAtras = (d) => new Date(agora - d * 864e5).toISOString();
const USUARIO = { id: '00000000-0000-0000-0000-0000000000e2', email: 'auditoria@teste.local', aud: 'authenticated', role: 'authenticated' };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const exp = Math.floor(agora / 1000) + 36000;
const SESSAO = {
  access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: USUARIO.id, email: USUARIO.email, exp, role: 'authenticated' })}.teste`,
  refresh_token: 'teste', token_type: 'bearer', expires_in: 36000, expires_at: exp, user: USUARIO,
};
const HISTORICO = [
  { id: 'h1', modo: 'perguntar', entrada: 'O que significa a rejeição 1037?', titulo: 'Rejeição 1037: Alíquota da CBS inválida', doc_type: 'nfe', resumo: {}, created_at: diasAtras(0.01) },
  { id: 'h2', modo: 'validar', entrada: 'Rejeição 539: Duplicidade de NF-e com diferença na Chave de Acesso', titulo: 'Rejeição 539', doc_type: 'nfe', resumo: {}, created_at: diasAtras(0.2) },
  ...Array.from({ length: 12 }, (_, i) => ({ id: `hx${i}`, modo: i % 2 ? 'validar' : 'perguntar', entrada: `Rejeição ${600 + i}`, titulo: `Rejeição ${600 + i}`, doc_type: 'cte', resumo: {}, created_at: diasAtras(2 + i) })),
];
const respostaAsk = (pergunta) => ({
  pergunta, doc_type: 'nfe', cobertura: 'completa', trechos: [], calculo: null,
  ia: { resposta: 'A rejeição 1037 ocorre quando a alíquota da CBS (pCBS) não corresponde à alíquota vigente. Em 2026 use 0,90%.', passos: ['Abra o item da nota no CAVOK.', 'Confira a Alíquota da CBS (pCBS) e informe 0,90.', 'Transmita de novo.'], fontes: ['F1'], cobertura: 'completa', modelo: 'teste' },
  resumo: ['A alíquota da CBS deve corresponder à alíquota de referência vigente para o período (NT 2025.002, regra UB56-10).'],
  campos: [{ campo: 'pCBS', rotulo: 'Alíquota da CBS', grau: 'afetado' }],
  codigos: [{ codigo: '1037', regras: [{ regra_validacao: 'UB56-10', mensagem_oficial: 'Rejeição: Alíquota da CBS inválida', fonte: { codigo_documento: 'NT 2025.002', versao_documento: '1.61' } }] }],
});
// Pergunta sobre troco: o servidor liga ao campo de pagamento da NF-e e,
// como ruído, a um campo da tela do MDF-e.
const respostaTroco = (pergunta, docType) => ({
  pergunta, doc_type: docType || 'nfe', cobertura: 'parcial', trechos: [], calculo: null, ia: null, codigos: [],
  resumo: ['Confira se a soma de formas_pagamento bate com o valor_total e o campo forma_pagamento. Na nota de serviço, veja valor_servico e codigo_tributacao_nacional_iss.'],
  campos: [
    { tela: 'mdfe', menu: 'Financeiro > Notas fiscais > MDF-e', rota: '/cvk/contabil/mdfe/', campo: 'Valor Total da Carga', grau: 'afetado', tags: ['vCarga'] },
    { tela: 'nfe', menu: 'Financeiro > Notas fiscais > NF-e', rota: '/cvk/contabil/nfe/', campo: 'Forma de pagamento', grau: 'afetado', tags: ['detPag', 'tPag', 'vPag'] },
  ],
});
// Erro de IE sem tela conhecida: a IA pergunta a tela e oferece as do
// documento; a resposta seguinte (com a tela) já traz a solução.
// Responde a solução só quando a mensagem anterior do Copiloto foi a pergunta de triagem.
const respostaTriagem = (pergunta, docType, conversa) => (conversa || []).some((t) => /Pergunta:/.test(t && t.resposta || ''))
  ? { pergunta, doc_type: docType || 'nfe', cobertura: 'completa', trechos: [], calculo: null, codigos: [], resumo: [],
      tela: { nome: 'Cadastro de clientes', menu: 'Cadastros > Clientes', rota: '/cvk/cadastros/clientes/' },
      campos: [{ tela: 'cliente', menu: 'Cadastros > Clientes', rota: '/cvk/cadastros/clientes/', campo: 'Inscrição Estadual', grau: 'afetado', tags: ['IE'] }],
      ia: { resposta: 'Corrija a Inscrição Estadual do cliente no cadastro.', passos: ['Abra o cadastro do cliente.', 'Corrija a Inscrição Estadual.'], cobertura: 'completa', modelo: 'teste',
            suporte: { cenario: 'solucao', erro: 'IE do destinatário inválida.', causa_raiz: 'IE do cliente com dígito errado.', onde_ajustar: 'Cadastros > Clientes, campo Inscrição Estadual.' } } }
  : { pergunta, doc_type: docType || 'nfe', cobertura: 'parcial', trechos: [], calculo: null, codigos: [], resumo: [], campos: [],
      telas_opcoes: ['NF-e', 'Parametrizações NFe', 'Cadastro de clientes', 'Sede'],
      ia: { resposta: 'A SEFAZ recusou a IE do destinatário.', passos: [], cobertura: 'parcial', modelo: 'teste',
            suporte: { cenario: 'triagem', erro: 'A SEFAZ recusou a IE do destinatário.', pergunta_triagem: 'Em qual tela do CAVOK o erro aparece?' } } };
const RPC = {
  metricas_chat: { semanas: [{ semana: '2026-12-14', chat_resposta: 40, chat_sim: 12, chat_nao: 3, chat_triagem: 9, chat_sem_base: 4, chat_limite: 1 }], triagens: [{ pergunta: 'Em qual tela do CAVOK o erro aparece?', vezes: 7 }], resolucoes: { aprovadas: 3, pendentes: 2, obsoletas: 0, usos: 11 } },
  sugestoes_mapeamento: [{ codigo: '209', doc_type: 'nfe', tela: 'Sede', resolucoes: 2, ultima: diasAtras(1), exemplo: 'Rejeição 209: IE do emitente inválida' }],
  painel_gerencial: { dias: 30, consultas: 240, validacoes: 150, perguntas: 90, usuarios: 9, perguntas_sem_base: 12, feedback: { total: 40, resolveu: 31, mediana_minutos: 14 }, solucoes: { total: 22, novas: 5 }, top_rejeicoes: [{ cod: '1037', consultas: 31, tem_regra: true, solucoes: 3 }, { cod: '778', consultas: 9, tem_regra: false, solucoes: 0 }], lacunas: [{ cod: '778', consultas: 9, tem_regra: false, solucoes: 0 }] },
  dashboard_uso: { gerado_em: new Date(agora).toISOString(), resumo: { online: 1, usuarios_ativos: 6, usuarios_total: 11, consultas: 240, erros: 51, erros_pendentes: 7 }, online: [{ email: 'ana@empresa.com.br', papel: 'revisor', pagina: 'revisor', visto_em: new Date(agora).toISOString() }], top_usuarios: [{ email: 'ana.maria.souza@empresa-transportes.com.br', papel: 'revisor', consultas: 80, validacoes: 50, perguntas: 30 }], erros_comuns: [{ cod: '1037', mensagem: 'Alíquota da CBS inválida', n: 20, tem_regra: true }], erros_pendentes: [{ cod: '778', n: 3, tem_regra: false }] },
};
const API = {
  '/v1/scrape/status': { status: 'unchanged', last_run: diasAtras(0.1), active_targets: 186 },
  '/v1/rules': { data: [], page: 1, limit: 100, total: 0 },
  '/v1/notas-tecnicas': fixture('notas-tecnicas.json'),
  '/v1/calendario': fixture('calendario.json'),
  '/v1/referencias': { data: [], total: 0 },
};

async function novoContexto(navegador, tela, { papel = 'admin' } = {}) {
  const ctx = await navegador.newContext({ ...TELAS[tela], locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
  await ctx.addInitScript(([s]) => {
    localStorage.setItem('sb-okgkebsridvnkyhewijk-auth-token', s);
    localStorage.setItem('kmm.cookies.v1', JSON.stringify({ preferencias: false, em: new Date().toISOString() }));
  }, [JSON.stringify(SESSAO)]);
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  const perguntas = []; // corpo de cada POST /v1/ask, para conferir o documento buscado
  await ctx.route(/supabase\.co/, async (rota) => {
    const req = rota.request(); const url = new URL(req.url()); const p = url.pathname; const m = req.method();
    const json = (corpo, status = 200) => rota.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(corpo) });
    if (m === 'OPTIONS') return rota.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    if (p.startsWith('/auth/v1/user')) return json(USUARIO);
    if (p.startsWith('/auth/v1/logout')) return rota.fulfill({ status: 204 });
    if (p.startsWith('/auth/v1/')) return json(SESSAO);
    if (p === '/rest/v1/user_roles') return json(papel ? { role: papel } : null);
    if (p === '/rest/v1/consultas') {
      if (m === 'GET') return json(HISTORICO);
      if (m === 'POST') { const b = JSON.parse(req.postData() || '{}'); return json({ id: `n${Date.now()}`, created_at: new Date().toISOString(), ...(Array.isArray(b) ? b[0] : b) }, 201); }
      return json([]);
    }
    if (p.startsWith('/rest/v1/rpc/')) { const n = p.split('/').pop(); return json(n in RPC ? RPC[n] : []); }
    if (p.startsWith('/rest/v1/')) return json(m === 'GET' ? [] : {}, m === 'GET' ? 200 : 201);
    if (p.startsWith('/functions/v1/api-v1')) {
      const rotaApi = p.replace('/functions/v1/api-v1', '');
      if (rotaApi === '/v1/ask') {
        const corpo = JSON.parse(req.postData() || '{}'); perguntas.push(corpo);
        if (/inscri[cç][aã]o estadual do destinat|aparece na tela/i.test(corpo.pergunta || '')) return json(respostaTriagem(corpo.pergunta, corpo.doc_type, corpo.conversa));
        return json(/troco/i.test(corpo.pergunta || '') ? respostaTroco(corpo.pergunta, corpo.doc_type) : respostaAsk(corpo.pergunta || ''));
      }
      if (API[rotaApi]) return json(API[rotaApi]);
      if (m === 'GET') return json({ data: [], total: 0 });
      return json({ ok: true, data: [] });
    }
    return json({});
  });
  const pagina = await ctx.newPage();
  const erros = [];
  pagina.on('pageerror', (e) => erros.push(`erro de JavaScript: ${e.message}`));
  pagina.on('console', (msg) => { if (msg.type() === 'error') erros.push(`console: ${msg.text().slice(0, 300)}`); });
  return { ctx, pagina, erros, perguntas };
}

// Texto sem documento: o revisor pergunta qual é. Responde com o documento dado.
async function escolherDocumento(pagina, doc = 'nfe') {
  const botao = pagina.locator(`.escolha-doc [data-escolher-doc="${doc}"]`);
  await botao.waitFor({ timeout: 10000 });
  await botao.click();
}
const capturar = (pagina, nome) => pagina.screenshot({ path: path.join(CAPTURAS, `${nome}.png`) });
const altura = (pagina, sel) => pagina.evaluate((s) => Math.round(document.querySelector(s).getBoundingClientRect().height), sel);

async function semEstouro(pagina, onde) {
  const r = await pagina.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: document.documentElement.clientWidth }));
  assert.ok(r.sw <= r.w, `${onde}: a página estoura a largura (${r.sw}px de conteúdo numa tela de ${r.w}px)`);
}
function sobrepoe(a, b) {
  return a && b && !(a.x >= b.x + b.width || a.x + a.width <= b.x || a.y >= b.y + b.height || a.y + a.height <= b.y);
}

let navegador;
before(async () => {
  fs.mkdirSync(CAPTURAS, { recursive: true });
  servidor = http.createServer(servir);
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  BASE = `http://127.0.0.1:${servidor.address().port}/`;
  navegador = await chromium.launch();
});
after(async () => {
  await navegador?.close();
  servidor?.close();
});

for (const tela of Object.keys(TELAS)) {
  test(`${tela}: validar, perguntar, histórico e avisos`, async () => {
    const { ctx, pagina, erros } = await novoContexto(navegador, tela);
    try {
      await pagina.goto(`${BASE}index.html`);
      await pagina.waitForSelector('#authUserLabel:not(.hidden)', { state: 'attached', timeout: 15000 });
      assert.match(pagina.url(), /index\.html/, 'com sessão, o revisor não deveria mandar para o login');
      assert.equal(await pagina.textContent('#tituloAbertura'), 'Olá, Auditoria. Qual erro vamos resolver?', 'a abertura deveria saudar a pessoa logada');
      await capturar(pagina, `${tela}-01-inicio`);
      await semEstouro(pagina, 'início');

      if (tela === 'celular') {
        const topo = await altura(pagina, '.topo');
        assert.ok(topo <= MAX_TOPO_CELULAR, `topo do celular com ${topo}px (máximo ${MAX_TOPO_CELULAR}px)`);
        assert.ok(await pagina.locator('#trilho [data-acao="painel"]').isVisible(), 'admin no celular deveria ver o Painel na barra de baixo');
      }

      // Validar uma rejeição
      await pagina.fill('#jsonPayloadInput', 'Rejeição 1037: Alíquota da CBS inválida');
      await pagina.click('#validateBtn');
      await capturar(pagina, `${tela}-02a-qual-documento`);
      await escolherDocumento(pagina, 'nfe');
      await pagina.waitForSelector('#conversationFeed [data-answer="diagnostico"]', { timeout: 15000 });
      await pagina.waitForTimeout(600);
      await capturar(pagina, `${tela}-02-validar`);
      await semEstouro(pagina, 'laudo da rejeição');

      // "de alíquota" não é a UF AL, e CT-e não cai em campo de NF-e
      await pagina.fill('#jsonPayloadInput', 'CT-e: Rejeição: Percentual de redução de alíquota do Município não é válido para este cClassTrib');
      await pagina.click('#validateBtn');
      const escolha = pagina.locator('.escolha-doc [data-escolher-doc="cte"]');
      if (await escolha.isVisible().catch(() => false)) await escolha.click();
      await pagina.waitForFunction(() => document.querySelectorAll('#conversationFeed [data-answer="diagnostico"]').length >= 2 && !document.querySelector('#conversationFeed [data-answer="diagnostico"]:last-of-type[aria-busy="true"]'), null, { timeout: 15000 });
      const laudoCte = await pagina.locator('#conversationFeed [data-answer="diagnostico"]').last().innerText();
      assert.doesNotMatch(laudoCte, /FCP \(AL\)|Notas fiscais > NF-e/, 'erro de CT-e apontou campo de NF-e');

      const exemplo = pagina.locator('[data-sample="nfe_xml_calc"]');
      if (await exemplo.isVisible()) {
        await exemplo.click();
        if (await pagina.inputValue('#jsonPayloadInput')) await pagina.click('#validateBtn');
        await pagina.waitForTimeout(1500);
        await capturar(pagina, `${tela}-03-xml`);
        await semEstouro(pagina, 'laudo do XML');
      }

      // Perguntar
      await pagina.fill('#jsonPayloadInput', 'O que significa a rejeição 1037?');
      await pagina.click('#validateBtn');
      await pagina.waitForSelector('[data-answer="perguntar"]', { timeout: 15000 });
      await pagina.waitForTimeout(600);
      await pagina.evaluate(() => document.activeElement && document.activeElement.blur());
      await capturar(pagina, `${tela}-04-perguntar`);
      await semEstouro(pagina, 'resposta do Perguntar');
      const resposta = await altura(pagina, '#conversationFeed');
      assert.ok(resposta >= MIN_RESPOSTA[tela], `área da resposta com ${resposta}px (mínimo ${MIN_RESPOSTA[tela]}px)`);

      // "Onde mexer" vem aberto na bancada e recolhido no celular
      assert.equal(await pagina.locator('[data-answer="perguntar"] details.onde-mexer[open]').count(), tela === 'desktop' ? 1 : 0, '"Onde mexer" aberto ou recolhido na tela errada');

      // Bancada: a conversa no meio e só o laudo do turno escolhido à direita
      if (tela === 'desktop') {
        const visiveis = () => pagina.evaluate(() => [...document.querySelectorAll('#conversationFeed > [data-answer]')].filter((e) => e.offsetParent).map((e) => e.dataset.answer));
        assert.deepEqual(await visiveis(), ['perguntar'], 'o laudo deveria mostrar só o último turno');
        await pagina.locator('#conversaLista').getByRole('button', { name: 'Abrir o laudo' }).first().click();
        assert.deepEqual(await visiveis(), ['diagnostico'], 'não abriu o laudo do turno escolhido');
        await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
        await pagina.getByRole('button', { name: 'Copiar laudo' }).click();
        await pagina.locator('.toast', { hasText: 'Laudo copiado' }).waitFor();
        const copiado = await pagina.evaluate(() => navigator.clipboard.readText());
        assert.match(copiado, /UB56-10/, 'o laudo copiado não traz a regra');
        assert.doesNotMatch(copiado, /Copiar laudo|Trocar o documento/, 'o laudo copiado traz botões');
      } else {
        assert.equal(await pagina.locator('#conversaLista').isVisible(), false, 'no celular a conversa é o próprio feed');
      }

      // Aviso (toast) não cobre o botão principal
      await pagina.evaluate(() => window.KMM.toast('Consulta apagada do histórico.', { tipo: 'ok', acao: { rotulo: 'Desfazer', fazer: () => {} } }));
      await pagina.waitForTimeout(400);
      const caixaToast = await pagina.locator('.toast').last().boundingBox();
      const caixaBotao = await pagina.locator('#validateBtn').boundingBox();
      await capturar(pagina, `${tela}-05-aviso`);
      assert.ok(!sobrepoe(caixaToast, caixaBotao), 'o aviso (toast) cobre o botão principal');
      assert.ok(!sobrepoe(caixaToast, await pagina.locator('#jsonPayloadInput').boundingBox()), 'o aviso (toast) cobre o campo');

      // Celular com teclado aberto: a resposta continua visível
      if (tela === 'celular') {
        await pagina.setViewportSize({ width: 375, height: 480 });
        await pagina.focus('#jsonPayloadInput');
        await pagina.waitForTimeout(400);
        await capturar(pagina, `${tela}-06-teclado`);
        const comTeclado = await altura(pagina, '#conversationFeed');
        assert.ok(comTeclado >= MIN_RESPOSTA.teclado, `com o teclado aberto, a resposta fica com ${comTeclado}px (mínimo ${MIN_RESPOSTA.teclado}px)`);
        await pagina.evaluate(() => document.activeElement.blur());
        await pagina.setViewportSize(TELAS.celular.viewport);
        await pagina.click('#trilho [data-acao="historico"]');
      }

      // Histórico: busca, vazio e apagar com Desfazer
      await pagina.waitForSelector('#historyDrawer [data-history-open]', { state: 'visible', timeout: 10000 });
      await pagina.fill('#historySearch', 'zzzz-nada');
      await pagina.waitForTimeout(300);
      await capturar(pagina, `${tela}-07-historico-vazio`);
      await pagina.fill('#historySearch', '');
      await pagina.locator('[data-history-delete]').first().click();
      await pagina.waitForSelector('.toast', { timeout: 5000 });
      await capturar(pagina, `${tela}-08-historico-apagar`);
      await semEstouro(pagina, 'histórico');
      if (tela === 'celular') await pagina.keyboard.press('Escape');

      // Base normativa e suas abas
      await pagina.click('#openScraperBtn');
      for (const aba of ['rules', 'nts', 'reforma', 'ingest', 'logs']) {
        await pagina.click(`#baseAbas [role="tab"][data-tab-value="${aba}"]`);
        await pagina.waitForTimeout(500);
        await capturar(pagina, `${tela}-09-base-${aba}`);
        await semEstouro(pagina, `base normativa, aba ${aba}`);
      }
      await pagina.click('#closeScraperBtn');

      // Apagar tudo: confirmação e Esc
      if (tela === 'celular') await pagina.click('#trilho [data-acao="historico"]');
      await pagina.click('#historyClearBtn');
      await pagina.waitForSelector('.popup', { timeout: 5000 });
      await capturar(pagina, `${tela}-10-confirmar`);
      await pagina.keyboard.press('Escape');

      assert.deepEqual(erros, [], 'erros no navegador');
    } finally {
      await ctx.close();
    }
  });

  test(`${tela}: painel da equipe e dashboard`, async () => {
    const { ctx, pagina, erros } = await novoContexto(navegador, tela);
    try {
      await pagina.goto(`${BASE}admin.html`);
      await pagina.waitForSelector('.painel-numeros', { timeout: 15000 });
      await pagina.waitForTimeout(800);
      await capturar(pagina, `${tela}-20-painel`);
      await semEstouro(pagina, 'painel');
      if (tela === 'desktop') await pagina.getByRole('link', { name: 'Dashboard de uso' }).click();
      else {
        await pagina.getByRole('combobox', { name: 'Seção do Painel' }).click();
        await pagina.getByRole('option', { name: 'Dashboard de uso' }).click();
      }
      await pagina.waitForSelector('.dash-numeros', { timeout: 15000 });
      await capturar(pagina, `${tela}-21-dashboard`);
      await semEstouro(pagina, 'dashboard');
      if (tela === 'celular') {
        const topo = await altura(pagina, '.topo');
        assert.ok(topo <= MAX_TOPO_CELULAR, `topo do painel no celular com ${topo}px (máximo ${MAX_TOPO_CELULAR}px)`);
      }
      assert.deepEqual(erros, [], 'erros no navegador');
    } finally {
      await ctx.close();
    }
  });

  test(`${tela}: sem documento no texto, o revisor pergunta qual é`, async () => {
    const { ctx, pagina, erros, perguntas } = await novoContexto(navegador, tela);
    try {
      await pagina.goto(`${BASE}index.html`);
      await pagina.waitForSelector('#authUserLabel:not(.hidden)', { state: 'attached', timeout: 15000 });
      const enviar = async (texto) => {
        await pagina.fill('#jsonPayloadInput', texto);
        await pagina.click('#validateBtn');
      };
      const ultimaBusca = async (n) => {
        await pagina.waitForFunction((k) => document.querySelectorAll('[data-answer="diagnostico"]:not([aria-busy="true"]), [data-answer="perguntar"]:not([aria-busy="true"])').length >= k, n, { timeout: 15000 });
        return perguntas[perguntas.length - 1].doc_type;
      };
      // Texto puro: pergunta antes de buscar, sem NFC-e (o CAVOK não emite).
      await enviar('Rejeição 1037: Alíquota da CBS inválida');
      await pagina.locator('.escolha-doc').waitFor({ timeout: 10000 });
      assert.equal(perguntas.length, 0, 'não deveria buscar antes de saber o documento');
      const opcoes = await pagina.$$eval('.escolha-doc [data-escolher-doc]', (b) => b.map((x) => x.getAttribute('data-escolher-doc')));
      assert.deepEqual(opcoes, ['nfe', 'cte', 'mdfe', 'nfse']);
      await capturar(pagina, `${tela}-11-qual-documento`);
      await escolherDocumento(pagina, 'mdfe');
      assert.equal(await ultimaBusca(1), 'mdfe');
      assert.match(await pagina.locator('[data-busca-doc]').last().innerText(), /MDF-e/);
      assert.equal(await pagina.locator('.escolha-doc').count(), 0, 'a pergunta some depois da escolha');
      // O documento escolhido vale para as mensagens seguintes: não pergunta de novo.
      await enviar('Rejeição 611: Chave de acesso inválida');
      assert.equal(await ultimaBusca(2), 'mdfe');
      assert.equal(await pagina.locator('.escolha-doc').count(), 0, 'perguntou o documento de novo na mesma conversa');
      // Trocar o documento: pergunta de novo e refaz.
      await pagina.locator('[data-trocar-doc]').last().click();
      await escolherDocumento(pagina, 'cte');
      assert.equal(await ultimaBusca(3), 'cte');
      // O texto cita o documento: não pergunta.
      await enviar('Rejeição 539 da NF-e: Duplicidade com diferença na chave');
      assert.equal(await ultimaBusca(4), 'nfe');
      assert.equal(await pagina.locator('.escolha-doc').count(), 0, 'com o documento no texto, não deveria perguntar');
      await capturar(pagina, `${tela}-12-documento-buscado`);
      // Erro de NF-e não aponta campo de outro documento (havia regra do MDF-e
      // casando por "total" e "pagamentos").
      await enviar('Rejeição: Ausência de troco quando o valor dos pagamentos informados for maior que o total da nota');
      await ultimaBusca(5);
      const laudo = await pagina.locator('[data-answer="diagnostico"]').last().textContent(); // "Onde corrigir" vem recolhido
      await pagina.locator('[data-answer="diagnostico"]').last().screenshot({ path: path.join(CAPTURAS, `${tela}-13-troco-nfe.png`) });
      assert.doesNotMatch(laudo, /MDF-e|Valor Total da Carga/, 'laudo de NF-e citou campo ou tela do MDF-e');
      assert.match(laudo, /Forma de pagamento/, 'laudo de NF-e deveria apontar Forma de pagamento');
      // Perguntar também pergunta o documento, e a chave do JSON da NF-e
      // aparece com o nome do campo na tela do CAVOK.
      await enviar('Como resolvo o troco na nota?');
      assert.equal(await ultimaBusca(6), 'nfe');
      const resposta = pagina.locator('article.resposta').last();
      await resposta.getByText('forma_pagamento', { exact: false }).first().waitFor();
      const textoResposta = await resposta.innerText();
      assert.match(textoResposta, /Forma de Pagamento \(forma_pagamento\)/, 'chave do JSON sem o nome do campo do CAVOK');
      assert.match(textoResposta, /Valor Total \(valor_total\)/, 'chave do JSON sem o nome do campo do CAVOK');
      assert.match(textoResposta, /Aba Formas de pagamento \(formas_pagamento\)/, 'coleção do JSON sem o nome da aba');
      // Na NFS-e a mesma chave tem outro sentido: vale o mapeamento da NFS-e Nacional.
      await enviar('Como resolvo o troco na NFS-e?');
      assert.equal(await ultimaBusca(7), 'nfse');
      const respostaNfse = pagina.locator('article.resposta').last();
      await respostaNfse.getByText('forma_pagamento', { exact: false }).first().waitFor();
      const textoNfse = await respostaNfse.innerText();
      assert.doesNotMatch(textoNfse, /Forma de Pagamento \(forma_pagamento\)|Aba Formas/, 'NFS-e usou o nome do campo da NF-e');
      assert.match(textoNfse, /Valor monetário do serviço \(valor_servico\)/, 'chave do JSON da NFS-e sem o nome do campo');
      assert.match(textoNfse, /Código de tributação nacional do ISSQN \(codigo_tributacao_nacional_iss, vem do cadastro de Serviço\)/, 'não disse que o campo vem do cadastro de Serviço');
      // Triagem da tela: resposta primeiro, telas como botões, demonstrações
      // recolhidas; um clique na tela responde e traz a solução.
      await enviar('Erro ao transmitir a NF-e: inscrição estadual do destinatário inválida');
      const tri = pagina.locator('article.resposta').last();
      await tri.locator('.telas-opcoes button').first().waitFor();
      assert.equal(await tri.locator('.telas-opcoes button').count(), 4, 'triagem sem os botões de tela');
      assert.equal(await tri.locator('details.demonstracao[open], details.base-detalhes[open]').count(), 0, 'demonstração aberta por padrão');
      await capturar(pagina, `${tela}-14-triagem-tela`);
      const antesTela = perguntas.length;
      await tri.locator('.telas-opcoes button', { hasText: 'Cadastro de clientes' }).click();
      await pagina.waitForFunction((n) => document.querySelectorAll('.tela-informada').length > 0);
      assert.equal(perguntas.length, antesTela + 1, 'o clique na tela deveria fazer uma consulta');
      const ultimoPedido = perguntas[perguntas.length - 1];
      assert.match(ultimoPedido.pergunta, /Cadastro de clientes/);
      assert.ok((ultimoPedido.conversa || []).length >= 1, 'clique na tela não levou a conversa');
      const sol = pagina.locator('article.resposta').last();
      assert.match(await sol.locator('.ja-sei').innerText(), /Cadastro de clientes/, '"O que já sei" sem a tela');
      assert.equal(await sol.locator('details.demonstracao[open]').count(), 0, 'demonstração aberta por padrão');
      await capturar(pagina, `${tela}-15-solucao-na-tela`);
      // Nova consulta zera a conversa: o documento escolhido antes deixa de valer.
      // Dúvida aberta não pergunta o documento; busca sem ele.
      await pagina.evaluate(() => document.getElementById('historyNewBtn').click());
      await enviar('Qual o prazo para encerrar?');
      assert.equal(await ultimaBusca(1), undefined); // a conversa nova recomeça a contagem
      assert.equal(await pagina.locator('.escolha-doc').count(), 0, 'dúvida aberta não pergunta o documento')
      // Campo único: texto com JSON válido segue com o resumo do JSON; JSON quebrado
      // avisa o erro sem consultar nada.
      await enviar('Rejeição 539 na NF-e, o JSON segue: {"uf": "PR", "modelo": 55, "cnpj": "12.345.678/0001-90"}');
      assert.equal(await ultimaBusca(2), 'nfe');
      assert.match(perguntas[perguntas.length - 1].json_resumo || '', /uf: PR/);
      assert.doesNotMatch(perguntas[perguntas.length - 1].json_resumo || '', /pergunta/);
      const antes = perguntas.length;
      await enviar('Rejeição 539 {"uf": "PR", "modelo": }');
      await pagina.locator('[data-cenario="json_invalido"]').waitFor({ timeout: 10000 });
      assert.match(await pagina.locator('[data-cenario="json_invalido"]').innerText(), /Erro no JSON[\s\S]*Como continuar/i);
      assert.equal(perguntas.length, antes, 'JSON inválido não deveria consultar a API');
      assert.deepEqual(erros, [], 'erros no navegador');
    } finally {
      await ctx.close();
    }
  });

  test(`${tela}: painel, revisar resoluções em sequência`, async () => {
    const { ctx, pagina, erros } = await novoContexto(navegador, tela);
    try {
      const itens = ['1005', '1010', '1011'].map((c) => ({
        id: `r${c}`, pergunta: `Rejeição ${c} do CT-e`, resposta: `**Causa** da ${c}.`, passos: [], conversa: [], doc_type: 'cte', codigos: [c],
        fontes: [{ titulo: 'NT CT-e 2026.001' }], status: 'pendente', votos_sim: 0, votos_nao: 0, usos: 0,
      }));
      await ctx.route(/rest\/v1\/resolucoes_conversa/, async (rota) => {
        const req = rota.request(); const q = new URL(req.url()).searchParams;
        const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
        if (req.method() === 'OPTIONS') return rota.fulfill({ status: 200, headers });
        if (req.method() === 'PATCH') {
          Object.assign(itens.find((x) => x.id === q.get('id').slice(3)), JSON.parse(req.postData()));
          return rota.fulfill({ status: 204, headers });
        }
        const st = q.get('status');
        return rota.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(st ? itens.filter((x) => x.status === st.slice(3)) : itens) });
      });
      await pagina.goto(`${BASE}admin.html#resolucoes`);
      const lista = pagina.locator('.painel-lista li');
      await lista.first().waitFor();
      const aberto = pagina.locator('.painel-item');
      const titulo = aberto.getByRole('heading', { level: 2 });
      if (tela === 'celular') {
        assert.equal(await aberto.isVisible(), false, 'no celular a lista vem primeiro');
        await lista.first().getByRole('button').click();
      }
      assert.equal(await titulo.innerText(), 'Rejeição 1005 do CT-e');
      await capturar(pagina, `${tela}-23-resolucoes`);
      await semEstouro(pagina, 'resoluções');
      await pagina.getByRole('button', { name: 'Aprovar e ir para a próxima' }).click();
      await titulo.filter({ hasText: '1010' }).waitFor();
      assert.deepEqual(itens.map((x) => x.status), ['aprovada', 'pendente', 'pendente'], 'aprovou o item errado');
      await pagina.waitForFunction(() => document.querySelectorAll('.painel-lista li').length === 2);
      assert.equal(await titulo.innerText(), 'Rejeição 1010 do CT-e', 'a lista nova trocou o item aberto');
      await pagina.getByRole('button', { name: 'Marcar obsoleta' }).click();
      await titulo.filter({ hasText: '1011' }).waitFor();
      assert.equal(itens[1].status, 'obsoleta');
      if (tela === 'celular') {
        await pagina.getByRole('button', { name: 'Voltar à lista' }).click();
        assert.equal(await lista.first().isVisible(), true, 'não voltou à lista');
      }
      assert.deepEqual(erros, [], 'erros no navegador');
    } finally {
      await ctx.close();
    }
  });

  test(`${tela}: resposta montada sem IA`, async () => {
    const { ctx, pagina, erros } = await novoContexto(navegador, tela);
    try {
      const campo = { tela: 'nfe', menu: 'Financeiro > Notas fiscais > NF-e', rota: '/cvk/contabil/nfe/', campo: 'NCM', grau: 'possivel', tags: ['NCM'], itens: [{ tag: 'NCM', rotulo: 'NCM' }], confirmar: false };
      const base = { doc_type: 'nfe', resumo: [], trechos: [], codigos: [], divergencias: [], resolucoes: [], calculo: null };
      const suporte = { cenario: 'solucao', erro: '', pergunta_triagem: '', causa_raiz: 'Rejeição 778: Informado NCM (NCM) inexistente.', onde_ajustar: 'Possíveis campos, para conferir: Financeiro > Notas fiscais > NF-e > NCM.', por_que_corrigir: '', como_resolver: ['Confira o NCM do item.'], preenchimento: [], resumo_tecnico: '', ponto_atencao: '', proximo_passo: '' };
      await ctx.route(/api-v1\/v1\/ask$/, async (rota) => {
        if (rota.request().method() === 'OPTIONS') return rota.fallback();
        const { pergunta } = JSON.parse(rota.request().postData());
        const corpo = /Fran/.test(pergunta)
          ? { ...base, pergunta, campos: [], fora_do_tema: true, cobertura: 'nada', ia: { origem: 'base', modo: 'fora_da_base', cobertura: 'sem_base', resposta: 'Aqui eu só respondo sobre documentos fiscais, tributos e o CAVOK.', passos: [], campos: [] } }
          : { ...base, pergunta, campos: [campo], cobertura: 'oficial', ia: { origem: 'base', modo: 'destrave_rapido', resposta: suporte.causa_raiz, passos: suporte.como_resolver, campos: [campo], suporte } };
        return rota.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(corpo) });
      });
      await pagina.goto(`${BASE}index.html`);
      await pagina.waitForSelector('#authUserLabel:not(.hidden)', { state: 'attached' });
      const perguntar = async (texto) => {
        const n = await pagina.locator('[data-answer="perguntar"]').count();
        await pagina.fill('#jsonPayloadInput', texto);
        await pagina.click('#validateBtn');
        const card = pagina.locator('[data-answer="perguntar"]').nth(n);
        await card.locator('.resposta-padrao').waitFor();
        return card;
      };
      const rej = await perguntar('O que fazer com o NCM inexistente na NF-e?');
      const texto = await rej.innerText();
      assert.match(texto, /sem IA/, 'não avisa que a resposta veio sem IA');
      assert.doesNotMatch(texto, /IA tributária/, 'atribui à IA uma resposta que ela não escreveu');
      assert.match(texto, /Confira o NCM do item/, 'faltou o passo');
      assert.equal(await rej.locator('[data-campos-afetados]').getAttribute('data-campos-afetados'), '0', 'campo possível virou afetado');
      await capturar(pagina, `${tela}-24-sem-ia`);
      const fora = await perguntar('Qual a capital da França, na NF-e?');
      assert.match(await fora.innerText(), /só respondo sobre documentos fiscais/);
      assert.equal(await fora.locator('.onde-mexer').count(), 0, 'listou campos fora do tema');
      assert.doesNotMatch(await fora.innerText(), /Provável|Buscar na web/, 'selo ou busca na web fora do tema');
      await capturar(pagina, `${tela}-25-fora-do-tema`);
      await semEstouro(pagina, 'resposta sem IA');
      assert.deepEqual(erros, [], 'erros no navegador');
    } finally {
      await ctx.close();
    }
  });

  test(`${tela}: leitor não entra no painel`, async () => {
    const { ctx, pagina, erros } = await novoContexto(navegador, tela, { papel: null });
    try {
      await pagina.goto(`${BASE}admin.html`);
      await pagina.getByText('Sem acesso ao Painel').waitFor({ timeout: 15000 });
      await capturar(pagina, `${tela}-22-leitor`);
      assert.deepEqual(erros, [], 'erros no navegador');
    } finally {
      await ctx.close();
    }
  });
}
