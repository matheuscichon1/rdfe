/* Buscador das fontes oficiais, no navegador.
 *
 * O índice (data/buscador.json) é gerado pelo workflow "Índice do buscador":
 * o crawler visita as fontes oficiais e buscador/exportar.py grava título e
 * começo do texto de cada página. Aqui ele é carregado uma vez e consultado
 * com BM25 (título pesa 10), sem servidor e sem cota.
 *
 *   BuscadorLocal.buscar('Quando o grupo gIBSCBS é obrigatório?', { limite: 5 })
 *     -> { total, modo: 'todos' | 'algum', resultados: [{ url, host, tituloHtml, trechoHtml, pontos }] }
 *   BuscadorLocal.info() -> { paginas, geradoEm } (ou null se o índice não existe)
 */
(function () {
  'use strict';

  const URL_INDICE = 'data/buscador.json';
  // Palavras que não ajudam a achar a página: tiradas de perguntas em linguagem natural.
  const VAZIAS = new Set(('a o as os um uma uns umas de da do das dos em na no nas nos por para pra pelo pela pelos pelas ' +
    'com sem e ou que qual quais quando como onde porque por que se ser sao é e foi era ha tem ter deve devo pode posso ' +
    'isso isto esse essa este esta meu minha seu sua ao aos à às mais menos muito sobre entre ate até ja já nao não sim ' +
    'significa funciona preencher obrigatorio obrigatório').split(' ').map(fold));

  function fold(s) { return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
  function palavras(s) { return fold(s).match(/[\p{L}\p{N}_]+/gu) || []; }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // Termos da consulta: "frase entre aspas", prefixo* ou palavra solta.
  function termos(consulta) {
    const out = [];
    const re = /"([^"]+)"|([\p{L}\p{N}_][\p{L}\p{N}_\-.]*\*?)/gu;
    for (const m of String(consulta).matchAll(re)) {
      if (m[1] !== undefined) {
        const ws = palavras(m[1]);
        if (ws.length) out.push({ tipo: 'frase', ws });
        continue;
      }
      const ws = palavras(m[2]);
      if (!ws.length) continue;
      if (m[2].endsWith('*') && ws.length === 1 && ws[0].length >= 2) out.push({ tipo: 'prefixo', ws });
      else if (ws.length > 1) out.push({ tipo: 'frase', ws });
      else if (!VAZIAS.has(ws[0]) && (ws[0].length > 1 || /\d/.test(ws[0]))) out.push({ tipo: 'palavra', ws });
    }
    return out.slice(0, 12);
  }

  let carregando = null;
  function carregar() {
    if (carregando) return carregando;
    carregando = fetch(URL_INDICE, { cache: 'no-cache' }).then(async (r) => {
      if (!r.ok) throw Object.assign(new Error('Índice do buscador indisponível.'), { status: r.status });
      const dados = await r.json();
      const k = { docs: dados.docs || [], geradoEm: dados.gerado_em || 0, post: new Map(), tl: [], bl: [], seq: [] };
      k.docs.forEach((d, i) => {
        const tw = palavras(d.t), bw = palavras(d.b);
        k.tl.push(tw.length); k.bl.push(bw.length);
        k.seq.push(' ' + tw.join(' ') + ' | ' + bw.join(' ') + ' ');
        const add = (w, campo) => {
          let m = k.post.get(w);
          if (!m) k.post.set(w, (m = new Map()));
          const e = m.get(i) || [0, 0];
          e[campo]++;
          m.set(i, e);
        };
        tw.forEach((w) => add(w, 0));
        bw.forEach((w) => add(w, 1));
      });
      const n = k.docs.length || 1;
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
    const N = k.docs.length, idf = Math.log(1 + (N - m.size + 0.5) / (m.size + 0.5));
    const f = (tf, len, media) => (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * len / media));
    m.forEach(([t, b], i) => out.set(i, idf * (10 * f(t, k.tl[i], k.mediaT) + f(b, k.bl[i], k.mediaB))));
    return out;
  }

  function casar(k, termo) {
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
    const set = new Set(termo.ws);
    return { docs: out || new Map(), marca: (w) => set.has(w) };
  }

  function marcar(texto, marca) {
    return String(texto).split(/([\p{L}\p{N}_]+)/u)
      .map((p, j) => (j % 2 && marca(fold(p)) ? `<mark>${esc(p)}</mark>` : esc(p))).join('');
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
    if (!ts.length || !k.docs.length) return { total: 0, modo: 'todos', resultados: [] };
    const cs = ts.map((t) => casar(k, t));
    const marca = (w) => cs.some((c) => c.marca(w));
    let modo = 'todos';
    let hits = new Map(cs[0].docs);
    cs.slice(1).forEach((c) => {
      const nx = new Map();
      hits.forEach((s, i) => { if (c.docs.has(i)) nx.set(i, s + c.docs.get(i)); });
      hits = nx;
    });
    // Pergunta em linguagem natural raramente tem todas as palavras numa página:
    // sem resultado com todas, vale qualquer uma, e quem tem mais termos sobe.
    if (!hits.size && cs.length > 1) {
      modo = 'algum';
      hits = new Map();
      cs.forEach((c) => c.docs.forEach((s, i) => hits.set(i, (hits.get(i) || 0) + s)));
    }
    // O mesmo conteúdo costuma aparecer em mais de uma URL do mesmo site
    // (cópias, parâmetros): por site, fica só a de maior pontuação de cada título.
    const vistos = new Set();
    const ordem = [...hits].sort((a, b) => b[1] - a[1]).filter(([i]) => {
      const d = k.docs[i];
      const chave = d.t ? d.h + '\n' + fold(d.t) : d.u;
      if (vistos.has(chave)) return false;
      vistos.add(chave);
      return true;
    });
    return {
      total: ordem.length,
      modo,
      resultados: ordem.slice(0, limite).map(([i, s]) => {
        const d = k.docs[i];
        return { url: d.u, host: d.h, tituloHtml: d.t ? marcar(d.t, marca) : esc(d.u), trechoHtml: trecho(d.b, marca), pontos: s };
      }),
    };
  }

  async function info() {
    try {
      const k = await carregar();
      return { paginas: k.docs.length, geradoEm: k.geradoEm };
    } catch (_) {
      return null;
    }
  }

  window.BuscadorLocal = { buscar, info, termos, carregar };
})();
