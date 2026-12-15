/* Buscador das fontes oficiais, no navegador.
 *
 * O índice (data/buscador.json) é gerado pelo workflow "Índice do buscador":
 * o crawler visita as fontes oficiais e buscador/exportar.py grava o título e
 * o texto de cada página em trechos de ~1.000 caracteres. Aqui cada trecho é
 * pontuado com BM25 (título pesa 10) e cada página aparece pelo seu melhor
 * trecho, sem servidor e sem cota.
 *
 * As palavras são comparadas pelo radical ("rejeitada" acha "rejeição") e
 * siglas do domínio valem pelo nome por extenso ("NF-e" acha "nota fiscal
 * eletrônica"). O índice só é baixado na primeira busca (ou quando o campo
 * recebe foco); a contagem de páginas vem de um arquivo pequeno à parte.
 *
 *   BuscadorLocal.buscar('Quando o grupo gIBSCBS é obrigatório?', { limite: 5 })
 *     -> { total, modo: 'todos' | 'algum', resultados: [{ url, host, tituloHtml, trechoHtml, pontos }] }
 *   BuscadorLocal.info() -> { paginas, geradoEm } (ou null se o índice não existe)
 *   BuscadorLocal.preparar() -> baixa o índice em segundo plano
 */
(function () {
  'use strict';

  const URL_INDICE = 'data/buscador.json';
  const URL_META = 'data/buscador-meta.json';

  function fold(s) { return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
  function palavrasCruas(s) { return fold(s).match(/[\p{L}\p{N}_]+/gu) || []; }

  // Radical leve para português: tira a terminação mais comum e corta em 5
  // letras. Junta rejeição/rejeitada/rejeitar, cancelamento/cancelada,
  // fiscal/fiscais. Números e siglas curtas ficam como estão.
  const SUFIXOS = ['amente', 'mente', 'acoes', 'icoes', 'coes', 'soes', 'cao', 'sao', 'idades', 'idade',
    'adas', 'idas', 'ados', 'idos', 'ada', 'ida', 'ado', 'ido', 'ando', 'endo', 'indo', 'ais', 'eis',
    'ar', 'er', 'ir', 'as', 'es', 'os', 'a', 'e', 'o', 's'];
  function radical(w) {
    if (w.length <= 4 || /\d/.test(w)) return w;
    for (const s of SUFIXOS) {
      if (w.endsWith(s) && w.length - s.length >= 3) { w = w.slice(0, -s.length); break; }
    }
    return w.slice(0, 5);
  }
  function palavras(s) { return palavrasCruas(s).map(radical); }

  // Palavras que não ajudam a achar a página: tiradas de perguntas em linguagem natural.
  const VAZIAS = new Set(('a o as os um uma uns umas de da do das dos em na no nas nos por para pra pelo pela pelos pelas ' +
    'com sem e ou que qual quais quando como onde porque por que se ser sao é e foi era ha tem ter deve devo pode posso ' +
    'isso isto esse essa este esta meu minha seu sua ao aos à às mais menos muito sobre entre ate até ja já nao não sim ' +
    'significa funciona preencher obrigatorio obrigatório').split(' ').map(fold));

  // Siglas e nomes do domínio que querem dizer a mesma coisa. Cada grupo vira
  // uma alternativa: basta a página ter uma das formas.
  const SINONIMOS = [
    ['nf-e', 'nfe', 'nota fiscal eletronica'],
    ['nfc-e', 'nfce', 'nota fiscal de consumidor eletronica'],
    ['ct-e', 'cte', 'conhecimento de transporte eletronico'],
    ['mdf-e', 'mdfe', 'manifesto eletronico de documentos fiscais'],
    ['nfs-e', 'nfse', 'nota fiscal de servico eletronica', 'nota fiscal de servicos eletronica'],
    ['cstat', 'codigo de status'],
    ['cfop', 'codigo fiscal de operacoes e prestacoes'],
    ['ncm', 'nomenclatura comum do mercosul'],
    ['ibs', 'imposto sobre bens e servicos'],
    ['cbs', 'contribuicao social sobre bens e servicos', 'contribuicao sobre bens e servicos'],
    ['icms', 'imposto sobre circulacao de mercadorias'],
    ['nt', 'nota tecnica'],
    ['emissao', 'emitir', 'emitida', 'emitido'],
    ['autorizacao', 'autorizada', 'autorizar'],
    ['inutilizacao', 'inutilizar'],
  ];
  // Cada forma vira uma frase (com todas as palavras, como aparece na página).
  const SIN_TERMOS = SINONIMOS.map((g) => g.map((f) => palavras(f)));
  // Como a forma aparece entre os termos da consulta: inteira ("nf e", de
  // "NF-e") ou sem as palavras vazias ("nota fisca servi eletr").
  const SIN_CHAVES = SINONIMOS.map((g) => g.flatMap((f) => {
    const cheia = palavras(f).join(' ');
    const util = palavrasCruas(f).filter((w) => !VAZIAS.has(w)).map(radical).join(' ');
    return cheia === util ? [cheia] : [cheia, util];
  }));

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function termoDe(ws) { return ws.length > 1 ? { tipo: 'frase', ws } : { tipo: 'palavra', ws }; }

  // Termos da consulta: "frase entre aspas", prefixo* ou palavra solta.
  function termos(consulta) {
    let out = [];
    const re = /"([^"]+)"|([\p{L}\p{N}_][\p{L}\p{N}_\-.]*\*?)/gu;
    for (const m of String(consulta).matchAll(re)) {
      if (m[1] !== undefined) {
        const ws = palavras(m[1]);
        if (ws.length) out.push({ tipo: 'frase', ws });
        continue;
      }
      const cruas = palavrasCruas(m[2]);
      if (!cruas.length) continue;
      if (m[2].endsWith('*') && cruas.length === 1 && cruas[0].length >= 2) {
        const p = cruas[0].length > 5 ? radical(cruas[0]) : cruas[0];
        out.push({ tipo: 'prefixo', ws: [p] });
        continue;
      }
      const ws = cruas.map(radical);
      if (ws.length > 1) out.push({ tipo: 'frase', ws });
      else if (!VAZIAS.has(cruas[0]) && (ws[0].length > 1 || /\d/.test(ws[0]))) out.push({ tipo: 'palavra', ws });
    }
    out = comSinonimos(out);
    return out.slice(0, 12);
  }

  // Troca uma sigla (ou a sequência de palavras de um nome por extenso) por
  // uma alternativa com todas as formas do grupo.
  function comSinonimos(ts) {
    const res = [];
    for (let i = 0; i < ts.length; i++) {
      let achou = null;
      // Até 6 termos seguidos (o nome por extenso mais longo).
      for (let n = Math.min(6, ts.length - i); n >= 1 && !achou; n--) {
        const janela = ts.slice(i, i + n);
        if (janela.some((t) => t.tipo !== 'palavra' && t.tipo !== 'frase')) continue;
        const texto = janela.map((t) => t.ws.join(' ')).join(' ');
        const g = SIN_CHAVES.findIndex((cs) => cs.includes(texto));
        if (g >= 0) achou = { g, n };
      }
      if (!achou) { res.push(ts[i]); continue; }
      res.push({ tipo: 'alt', opcoes: SIN_TERMOS[achou.g].map(termoDe) });
      i += achou.n - 1;
    }
    return res;
  }

  function buscarJson(url) {
    return fetch(url, { cache: 'no-cache' }).then((r) => {
      if (!r.ok) throw Object.assign(new Error('Índice do buscador indisponível.'), { status: r.status });
      return r.json();
    });
  }

  let carregando = null;
  function carregar() {
    if (carregando) return carregando;
    carregando = buscarJson(URL_INDICE).then((dados) => {
      const docs = dados.docs || [];
      // Unidade de busca: um trecho de uma página. Índice antigo (versão 1) tem só "b".
      const k = { docs, geradoEm: dados.gerado_em || 0, un: [], post: new Map(), tl: [], bl: [], seq: [] };
      docs.forEach((d, di) => {
        const tw = palavras(d.t);
        const partes = Array.isArray(d.p) && d.p.length ? d.p : [d.b || ''];
        partes.forEach((texto) => {
          const ui = k.un.length;
          const bw = palavras(texto);
          k.un.push({ d: di, texto });
          k.tl.push(tw.length); k.bl.push(bw.length);
          k.seq.push(' ' + tw.join(' ') + ' | ' + bw.join(' ') + ' ');
          const add = (w, campo) => {
            let m = k.post.get(w);
            if (!m) k.post.set(w, (m = new Map()));
            const e = m.get(ui) || [0, 0];
            e[campo]++;
            m.set(ui, e);
          };
          tw.forEach((w) => add(w, 0));
          bw.forEach((w) => add(w, 1));
        });
      });
      const n = k.un.length || 1;
      k.mediaT = k.tl.reduce((a, b) => a + b, 0) / n || 1;
      k.mediaB = k.bl.reduce((a, b) => a + b, 0) / n || 1;
      k.vocab = [...k.post.keys()];
      return k;
    }).catch((e) => { carregando = null; throw e; });
    return carregando;
  }

  function pontuar(k, w) {
    const m = k.post.get(w), out = new Map();
    if (!m) return out;
    const N = k.un.length, idf = Math.log(1 + (N - m.size + 0.5) / (m.size + 0.5));
    const f = (tf, len, media) => (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * len / media));
    m.forEach(([t, b], i) => out.set(i, idf * (10 * f(t, k.tl[i], k.mediaT) + f(b, k.bl[i], k.mediaB))));
    return out;
  }

  function casar(k, termo) {
    if (termo.tipo === 'alt') {
      const cs = termo.opcoes.map((o) => casar(k, o));
      // Vale a melhor forma; as outras só desempatam (o trecho que traz a
      // sigla no título e o nome no texto sobe).
      const melhor = new Map(), soma = new Map();
      cs.forEach((c) => c.docs.forEach((s, i) => {
        melhor.set(i, Math.max(melhor.get(i) || 0, s));
        soma.set(i, (soma.get(i) || 0) + s);
      }));
      const out = new Map();
      melhor.forEach((s, i) => out.set(i, s + 0.1 * (soma.get(i) - s)));
      return { docs: out, marca: (w) => cs.some((c) => c.marca(w)) };
    }
    if (termo.tipo === 'prefixo') {
      const p = termo.ws[0], out = new Map();
      k.vocab.filter((v) => v.startsWith(p)).slice(0, 200)
        .forEach((v) => pontuar(k, v).forEach((s, i) => out.set(i, (out.get(i) || 0) + s)));
      return { docs: out, marca: (w) => w.startsWith(p) };
    }
    let out = null;
    termo.ws.forEach((w) => {
      const m = pontuar(k, w);
      if (!out) { out = m; return; }
      const nx = new Map();
      out.forEach((s, i) => { if (m.has(i)) nx.set(i, s + m.get(i)); });
      out = nx;
    });
    if (termo.ws.length > 1) {
      const frase = ' ' + termo.ws.join(' ') + ' ';
      [...out.keys()].forEach((i) => { if (!k.seq[i].includes(frase)) out.delete(i); });
    }
    const set = new Set(termo.ws.filter((w) => termo.ws.length === 1 || !VAZIAS.has(w)));
    return { docs: out || new Map(), marca: (w) => set.has(w) };
  }

  // marca recebe o radical da palavra.
  function marcar(texto, marca) {
    return String(texto).split(/([\p{L}\p{N}_]+)/u)
      .map((p, j) => (j % 2 && marca(radical(fold(p))) ? `<mark>${esc(p)}</mark>` : esc(p))).join('');
  }

  function trecho(corpo, marca) {
    const partes = String(corpo).split(/\s+/);
    let em = partes.findIndex((p) => palavras(p).some(marca));
    if (em < 0) em = 0;
    const ini = Math.max(0, em - 8);
    return (ini ? '…' : '') + marcar(partes.slice(ini, ini + 34).join(' '), marca) + (ini + 34 < partes.length ? '…' : '');
  }

  async function buscar(consulta, { limite = 5 } = {}) {
    const k = await carregar();
    const ts = termos(consulta);
    if (!ts.length || !k.un.length) return { total: 0, modo: 'todos', resultados: [] };
    const cs = ts.map((t) => casar(k, t));
    const marca = (w) => cs.some((c) => c.marca(w));
    let modo = 'todos';
    let hits = new Map(cs[0].docs);
    cs.slice(1).forEach((c) => {
      const nx = new Map();
      hits.forEach((s, i) => { if (c.docs.has(i)) nx.set(i, s + c.docs.get(i)); });
      hits = nx;
    });
    // Pergunta em linguagem natural raramente tem todas as palavras num trecho:
    // sem resultado com todas, vale qualquer uma, e quem tem mais termos sobe.
    if (!hits.size && cs.length > 1) {
      modo = 'algum';
      hits = new Map();
      cs.forEach((c) => c.docs.forEach((s, i) => hits.set(i, (hits.get(i) || 0) + s)));
    }
    // Cada página aparece uma vez, pelo melhor trecho. O mesmo conteúdo costuma
    // estar em mais de uma URL do mesmo site (cópias, parâmetros): por site,
    // fica só a de maior pontuação de cada título.
    const vistos = new Set();
    const ordem = [...hits].sort((a, b) => b[1] - a[1]).filter(([ui]) => {
      const d = k.docs[k.un[ui].d];
      const chaves = [d.u, d.t ? d.h + '\n' + fold(d.t) : d.u];
      if (chaves.some((c) => vistos.has(c))) return false;
      chaves.forEach((c) => vistos.add(c));
      return true;
    });
    return {
      total: ordem.length,
      modo,
      resultados: ordem.slice(0, limite).map(([ui, s]) => {
        const u = k.un[ui], d = k.docs[u.d];
        return { url: d.u, host: d.h, tituloHtml: d.t ? marcar(d.t, marca) : esc(d.u), trechoHtml: trecho(u.texto, marca), pontos: s };
      }),
    };
  }

  // Contagem de páginas sem baixar o índice: vem do arquivo pequeno. Índice
  // antigo, sem esse arquivo, cai no carregamento completo.
  async function info() {
    try {
      const m = await buscarJson(URL_META);
      return { paginas: m.paginas || 0, geradoEm: m.gerado_em || 0 };
    } catch (_) {
      try {
        const k = await carregar();
        return { paginas: k.docs.length, geradoEm: k.geradoEm };
      } catch (__) {
        return null;
      }
    }
  }

  function preparar() { carregar().catch(() => {}); }

  window.BuscadorLocal = { buscar, info, termos, carregar, preparar, radical };
})();
