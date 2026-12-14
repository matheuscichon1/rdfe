/*
 * Conserto de rejeição para a tela de emissão do CAVOK.
 *
 * Mostra, dentro do próprio CAVOK, o que a rejeição da SEFAZ quer dizer,
 * os passos para resolver, os campos a mexer (com botão que leva ao campo)
 * e, quando o XML é enviado, o valor informado e o esperado de cada item.
 *
 * Uso (contrato completo em docs/integracao-cavok.md):
 *
 *   <script src="https://matheuscichon1.github.io/rdfe/widget/cavok-conserto.js"></script>
 *   <div id="conserto"></div>
 *   <script>
 *     CavokConserto.abrir('#conserto', {
 *       cStat: '528',
 *       xMotivo: 'Rejeição: Valor do ICMS difere do produto BC e Alíquota',
 *       xml: xmlDaNota,                       // opcional
 *       aoIrParaCampo: (campo, tag) => { ... } // opcional
 *     });
 *   </script>
 *
 * O componente usa Shadow DOM: o CSS do CAVOK não o afeta e o dele não vaza.
 * A fonte é herdada da página.
 */
(function (global) {
  'use strict';

  var API_PADRAO = 'https://okgkebsridvnkyhewijk.supabase.co/functions/v1/api-v1';

  var CSS = [
    ':host { all: initial; display: block; font-family: inherit; color: #1C2733; }',
    '.caixa { border: 1px solid #CDD4CF; border-left: 4px solid #B8322A; border-radius: 6px; background: #fff; padding: 14px 16px; font-size: 14px; line-height: 1.5; max-width: 46rem; }',
    '.topo { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; margin: 0 0 6px; }',
    '.codigo { font-weight: 600; font-size: 16px; color: #B8322A; white-space: nowrap; }',
    '.motivo { color: #5E6B67; }',
    'h3 { font-size: 14px; font-weight: 600; margin: 14px 0 4px; color: #1C2733; }',
    'p { margin: 0; }',
    'ol { margin: 0; padding-left: 20px; }',
    'li + li { margin-top: 2px; }',
    '.campos { list-style: none; padding: 0; margin: 0; display: grid; gap: 6px; }',
    '.campo { display: flex; justify-content: space-between; gap: 12px; align-items: center; border: 1px solid #E3E8E4; border-radius: 4px; padding: 8px 10px; }',
    '.campo-nome { font-weight: 600; }',
    '.campo-tags { color: #5E6B67; font-size: 12px; }',
    '.campo-menu { color: #5E6B67; font-size: 12px; }',
    '.possivel { font-size: 12px; color: #9A6212; margin-left: 6px; font-weight: 400; }',
    'button { font: inherit; font-size: 14px; font-weight: 500; cursor: pointer; border-radius: 4px; padding: 5px 10px; border: 1px solid #2742A6; background: #2742A6; color: #fff; white-space: nowrap; }',
    'button:hover { background: #1D3384; }',
    'button:focus-visible { outline: none; box-shadow: 0 0 0 3px rgba(39, 66, 166, 0.28); }',
    'button.discreto { background: transparent; color: #2742A6; border-color: #CDD4CF; }',
    'button.discreto:hover { background: #E9EDF8; }',
    'table { border-collapse: collapse; width: 100%; font-size: 14px; }',
    'th, td { text-align: left; padding: 5px 6px; border-bottom: 1px solid #E3E8E4; vertical-align: top; }',
    'th { font-weight: 600; color: #5E6B67; }',
    'td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }',
    'td.sugerido { color: #1E7448; font-weight: 600; }',
    '.rodape { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-top: 14px; padding-top: 10px; border-top: 1px solid #E3E8E4; color: #5E6B67; font-size: 12px; flex-wrap: wrap; }',
    '.aviso { background: #FBF3E4; border-radius: 4px; padding: 8px 10px; color: #6E4A0C; }',
    '.carregando { color: #5E6B67; }',
    '.erro { border-left-color: #9A6212; }',
  ].join('\n');

  function esc(t) {
    return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function numero(v) {
    if (typeof v !== 'number' || !isFinite(v)) return v == null ? '' : esc(v);
    return v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  }

  function irPadrao(campo, tag) {
    if (campo && campo.rota) global.location.href = campo.rota + (tag ? '#' + encodeURIComponent(tag) : '');
  }

  function montar(r, opcoes) {
    var h = [];
    h.push('<div class="caixa" role="region" aria-label="Como resolver a rejeição ' + esc(r.codigo) + '">');
    h.push('<p class="topo"><span class="codigo">Rejeição ' + esc(r.codigo) + '</span>' +
      (r.mensagem ? '<span class="motivo">' + esc(String(r.mensagem).replace(/^Rejei[cç][aã]o:?\s*/i, '')) + '</span>' : '') + '</p>');

    if (r.o_que_aconteceu) {
      h.push('<h3>O que aconteceu</h3><p>' + esc(r.o_que_aconteceu) + '</p>');
    } else {
      h.push('<p class="aviso">A base ainda não explica esta rejeição. Ela foi registrada para a equipe fiscal pesquisar. Confira os campos abaixo e a regra oficial da NT.</p>');
    }

    if (r.passos && r.passos.length) {
      h.push('<h3>Como resolver</h3><ol>' + r.passos.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ol>');
    }

    if (r.valores && r.valores.length) {
      h.push('<h3>Na sua nota</h3><table><thead><tr><th>Item</th><th>Campo</th><th>Informado</th><th>Esperado</th></tr></thead><tbody>');
      r.valores.forEach(function (v) {
        h.push('<tr title="' + esc(v.mensagem) + '"><td>' + esc(v.item == null ? 'Nota' : v.item) + '</td><td>' + esc(v.campo) +
          '</td><td class="num">' + numero(v.informado) + '</td><td class="num sugerido">' + numero(v.sugerido) + '</td></tr>');
      });
      h.push('</tbody></table>');
    } else if (r.xml_erro) {
      h.push('<p class="aviso">O XML enviado não pôde ser lido: ' + esc(r.xml_erro) + '</p>');
    }

    if (r.campos && r.campos.length) {
      h.push('<h3>Campos a conferir no CAVOK</h3><ul class="campos">');
      r.campos.forEach(function (c, i) {
        var tags = (c.itens || []).map(function (it) { return esc(it.rotulo) + ' (' + esc(it.tag) + ')'; }).join(', ');
        h.push('<li class="campo"><div><div class="campo-nome">' + esc(c.campo) +
          (c.grau === 'possivel' ? '<span class="possivel">pode estar envolvido</span>' : '') + '</div>' +
          (tags ? '<div class="campo-tags">' + tags + '</div>' : '') +
          (c.menu ? '<div class="campo-menu">' + esc(c.menu) + '</div>' : '') + '</div>' +
          '<button type="button" data-campo="' + i + '">Ir para o campo</button></li>');
      });
      h.push('</ul>');
    }

    var origem = r.origem === 'ia' ? 'Resposta escrita só com a base normativa. Confira antes de transmitir.'
      : r.origem === 'base' ? 'Resumo tirado da base normativa. Confira antes de transmitir.'
      : 'Campos indicados pelo dicionário do CAVOK. Confira antes de transmitir.';
    h.push('<div class="rodape"><span>' + origem + '</span>' +
      '<button type="button" class="discreto" data-nao-ajudou>Não ajudou</button></div>');
    h.push('</div>');
    return h.join('');
  }

  function abrir(alvo, opcoes) {
    opcoes = opcoes || {};
    var host = typeof alvo === 'string' ? document.querySelector(alvo) : alvo;
    if (!host) throw new Error('CavokConserto: elemento não encontrado: ' + alvo);
    var raiz = host.shadowRoot || host.attachShadow({ mode: 'open' });
    var api = (opcoes.apiUrl || API_PADRAO).replace(/\/+$/, '');
    raiz.innerHTML = '<style>' + CSS + '</style><div class="caixa carregando" role="status">Buscando como resolver a rejeição ' + esc(opcoes.cStat) + '…</div>';

    var headers = { 'content-type': 'application/json' };
    if (opcoes.token) headers.authorization = 'Bearer ' + opcoes.token;
    var corpo = { cStat: String(opcoes.cStat || ''), xMotivo: opcoes.xMotivo || '' };
    if (opcoes.xml) corpo.xml = opcoes.xml;
    if (opcoes.docType) corpo.doc_type = opcoes.docType;

    return fetch(api + '/v1/conserto', { method: 'POST', headers: headers, body: JSON.stringify(corpo) })
      .then(function (resp) {
        return resp.json().catch(function () { return {}; }).then(function (j) {
          if (!resp.ok) throw new Error(j.error || ('A consulta falhou (HTTP ' + resp.status + ').'));
          return j;
        });
      })
      .then(function (r) {
        raiz.innerHTML = '<style>' + CSS + '</style>' + montar(r, opcoes);
        raiz.querySelectorAll('button[data-campo]').forEach(function (b) {
          b.addEventListener('click', function () {
            var c = r.campos[Number(b.getAttribute('data-campo'))];
            var tag = c && c.tags && c.tags[0];
            (opcoes.aoIrParaCampo || irPadrao)(c, tag);
          });
        });
        var nao = raiz.querySelector('button[data-nao-ajudou]');
        if (nao) nao.addEventListener('click', function () {
          nao.disabled = true;
          fetch(api + '/v1/ask/feedback', {
            method: 'POST', headers: headers,
            body: JSON.stringify({ pergunta: 'Rejeição ' + r.codigo + (r.mensagem ? ': ' + r.mensagem : ''), doc_type: r.doc_type, resolveu: false }),
          }).then(function () { nao.textContent = 'Registrado para a equipe'; })
            .catch(function () { nao.disabled = false; nao.textContent = 'Não registrou. Tentar de novo'; });
        });
        if (opcoes.aoCarregar) opcoes.aoCarregar(r);
        return r;
      })
      .catch(function (err) {
        raiz.innerHTML = '<style>' + CSS + '</style><div class="caixa erro" role="alert">Não foi possível buscar a explicação agora: ' +
          esc(err.message) + ' A rejeição continua na tela da SEFAZ; tente de novo em instantes.</div>';
        if (opcoes.aoErro) opcoes.aoErro(err);
      });
  }

  /**
   * Antes de transmitir: confere o XML e devolve uma Promise com
   * { pode_transmitir, proxima_rejeicao, pendencias, conferir, correcoes, ... }.
   * Com opcoes.alvo, também mostra o resultado no elemento.
   */
  function preValidar(xml, opcoes) {
    opcoes = opcoes || {};
    var api = (opcoes.apiUrl || API_PADRAO).replace(/\/+$/, '');
    var headers = { 'content-type': 'application/json' };
    if (opcoes.token) headers.authorization = 'Bearer ' + opcoes.token;
    return fetch(api + '/v1/pre-validar', { method: 'POST', headers: headers, body: JSON.stringify({ xml: String(xml || '') }) })
      .then(function (resp) {
        return resp.json().catch(function () { return {}; }).then(function (j) {
          if (!resp.ok) throw new Error(j.error || ('HTTP ' + resp.status));
          return j;
        });
      })
      .then(function (r) {
        var host = opcoes.alvo ? (typeof opcoes.alvo === 'string' ? document.querySelector(opcoes.alvo) : opcoes.alvo) : null;
        if (host) {
          var raiz = host.shadowRoot || host.attachShadow({ mode: 'open' });
          var h = [];
          if (r.pode_transmitir) {
            h.push('<h3>Pode transmitir</h3><p>Passou nas ' + esc(r.regras_conferidas) + ' regras conferidas.</p>');
          } else {
            h.push('<h3>Corrija antes de transmitir</h3>');
            h.push('<p>Rejeição provável: ' + esc(r.proxima_rejeicao.codigo || '') + ' – ' + esc(r.proxima_rejeicao.mensagem) + '</p>');
            if (r.pendencias.length) h.push('<ol>' + r.pendencias.map(function (p) { return '<li>' + esc(p.mensagem) + (p.como_corrigir ? ' <small>' + esc(p.como_corrigir) + '</small>' : '') + '</li>'; }).join('') + '</ol>');
          }
          if (r.correcoes.length) {
            h.push('<h3>Valores corrigidos</h3><ul>' + r.correcoes.map(function (c) {
              return '<li>' + esc(c.campo) + (c.item ? ' (item ' + esc(c.item) + ')' : '') + ': ' + esc(c.de) + ' → <b>' + esc(c.para) + '</b></li>';
            }).join('') + '</ul>');
          }
          raiz.innerHTML = '<style>' + CSS + '</style><div class="caixa" role="status">' + h.join('') + '</div>';
        }
        return r;
      });
  }

  global.CavokConserto = { abrir: abrir, preValidar: preValidar, versao: '1.1.0' };
})(typeof window !== 'undefined' ? window : this);
