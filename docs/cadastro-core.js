/*
 * Auditoria do cadastro de produtos.
 *
 * Lê a planilha de produtos exportada do CAVOK (CSV, com ; , ou tabulação, ou
 * um JSON com a lista) e confere, produto a produto:
 *   - NCM: existe e está vigente na tabela oficial (docs/data/ncm.json);
 *   - CEST: combina com o NCM (docs/data/cest.json);
 *   - unidade comercial × unidade tributável;
 *   - cClassTrib: existe e combina com o CST do IBS/CBS (docs/data/cclasstrib.json).
 *
 * As tabelas são passadas por quem chama; o módulo não faz rede. Funciona na
 * página (window.CadastroCore) e no Node (require), para os testes.
 */
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.CadastroCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const digitos = (v) => String(v == null ? '' : v).replace(/\D/g, '');
  const texto = (v) => String(v == null ? '' : v).trim();
  const semAcento = (s) => texto(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const chaveColuna = (s) => semAcento(s).replace(/[^a-z0-9]+/g, '');

  // Nomes de coluna aceitos para cada campo (sem acento, caixa e pontuação).
  const COLUNAS = {
    codigo: ['codigo', 'cod', 'codproduto', 'codigoproduto', 'cprod', 'referencia', 'ref', 'sku', 'id'],
    descricao: ['descricao', 'xprod', 'produto', 'nome', 'descricaoproduto', 'nomeproduto'],
    ncm: ['ncm', 'codigoncm', 'ncmsh', 'classificacaofiscal'],
    cest: ['cest', 'codigocest'],
    unidade: ['unidade', 'un', 'und', 'unid', 'ucom', 'unidadecomercial', 'unidademedida', 'um'],
    unidade_tributavel: ['unidadetributavel', 'utrib', 'untrib', 'undtrib', 'unidtrib', 'unidadetrib'],
    cst_ibscbs: ['cstibscbs', 'cstibs', 'cstcbs', 'cstreforma', 'cstis', 'cstibscbsis'],
    cclasstrib: ['cclasstrib', 'classtrib', 'cclass', 'classificacaotributaria', 'codigoclassificacaotributaria']
  };

  /** Divide uma linha de CSV respeitando aspas ("a;b" fica inteiro). */
  function dividirLinha(linha, sep) {
    const out = [];
    let atual = '';
    let aspas = false;
    for (let i = 0; i < linha.length; i++) {
      const c = linha[i];
      if (aspas) {
        if (c === '"' && linha[i + 1] === '"') { atual += '"'; i++; }
        else if (c === '"') aspas = false;
        else atual += c;
      } else if (c === '"') aspas = true;
      else if (c === sep) { out.push(atual); atual = ''; }
      else atual += c;
    }
    out.push(atual);
    return out.map((x) => x.trim());
  }

  function separadorProvavel(cabecalho) {
    const conta = (c) => dividirLinha(cabecalho, c).length;
    return ['\t', ';', ',', '|'].map((c) => [c, conta(c)]).sort((a, b) => b[1] - a[1])[0][0];
  }

  function mapearColunas(nomes) {
    const mapa = {};
    nomes.forEach((nome, i) => {
      const k = chaveColuna(nome);
      for (const [campo, aceitos] of Object.entries(COLUNAS)) {
        if (mapa[campo] == null && aceitos.includes(k)) mapa[campo] = i;
      }
    });
    // "CST" sozinho pode ser o do ICMS; só vale como CST do IBS/CBS se vier
    // ao lado do cClassTrib.
    if (mapa.cst_ibscbs == null && mapa.cclasstrib != null) {
      const i = nomes.findIndex((n) => chaveColuna(n) === 'cst');
      if (i >= 0) mapa.cst_ibscbs = i;
    }
    return mapa;
  }

  /** Parece uma planilha de produtos? (primeira linha com uma coluna NCM) */
  function pareceCadastro(conteudo) {
    const t = texto(conteudo);
    if (!t || t[0] === '{' || t[0] === '<') return false;
    if (t[0] === '[') {
      try {
        const d = JSON.parse(t);
        return Array.isArray(d) && d.length > 0 && typeof d[0] === 'object' && d[0] && Object.keys(d[0]).some((k) => chaveColuna(k) === 'ncm');
      } catch (e) { return false; }
    }
    const primeira = t.split(/\r?\n/, 1)[0];
    const nomes = dividirLinha(primeira, separadorProvavel(primeira));
    return nomes.length >= 2 && mapearColunas(nomes).ncm != null;
  }

  /**
   * Lê a planilha. Devolve { produtos: [{linha, codigo, descricao, ncm, cest,
   * unidade, unidade_tributavel, cst_ibscbs, cclasstrib}], colunas, erro }.
   */
  function lerCadastro(conteudo, { maxLinhas = 50000 } = {}) {
    const t = texto(conteudo).replace(/^﻿/, '');
    let nomes;
    let linhas;
    if (t[0] === '[') {
      let d;
      try { d = JSON.parse(t); } catch (e) { return { produtos: [], colunas: {}, erro: 'O JSON não abriu. Confira se é uma lista de produtos.' }; }
      if (!Array.isArray(d) || !d.length) return { produtos: [], colunas: {}, erro: 'O JSON não tem produtos.' };
      nomes = [...new Set(d.flatMap((o) => (o && typeof o === 'object' ? Object.keys(o) : [])))];
      linhas = d.map((o) => nomes.map((n) => (o && o[n] != null ? String(o[n]) : '')));
    } else {
      const todas = t.split(/\r?\n/).filter((l) => l.trim());
      if (todas.length < 2) return { produtos: [], colunas: {}, erro: 'A planilha precisa de um cabeçalho e pelo menos um produto.' };
      const sep = separadorProvavel(todas[0]);
      nomes = dividirLinha(todas[0], sep);
      linhas = todas.slice(1).map((l) => dividirLinha(l, sep));
    }
    const mapa = mapearColunas(nomes);
    if (mapa.ncm == null) {
      return { produtos: [], colunas: mapa, erro: 'Não achei a coluna NCM. O cabeçalho precisa ter uma coluna chamada NCM.' };
    }
    const cortadas = Math.max(0, linhas.length - maxLinhas);
    const pega = (cel, campo) => (mapa[campo] == null ? undefined : texto(cel[mapa[campo]]));
    const produtos = linhas.slice(0, maxLinhas).map((cel, i) => ({
      linha: i + 2,
      codigo: pega(cel, 'codigo') || '',
      descricao: pega(cel, 'descricao') || '',
      ncm: pega(cel, 'ncm'),
      cest: pega(cel, 'cest'),
      unidade: pega(cel, 'unidade'),
      unidade_tributavel: pega(cel, 'unidade_tributavel'),
      cst_ibscbs: pega(cel, 'cst_ibscbs'),
      cclasstrib: pega(cel, 'cclasstrib')
    }));
    return { produtos, colunas: mapa, cortadas, erro: null };
  }

  /** Índice dos CEST por prefixo de NCM, para sugerir o CEST de um NCM. */
  function indiceCest(cest) {
    const porPrefixo = new Map();
    if (!cest || !cest.cest) return porPrefixo;
    for (const [codigo, e] of Object.entries(cest.cest)) {
      for (const p of e.ncm || []) {
        if (!porPrefixo.has(p)) porPrefixo.set(p, []);
        porPrefixo.get(p).push(codigo);
      }
    }
    return porPrefixo;
  }

  const formatarCest = (c) => `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 7)}`;
  const formatarNcm = (c) => (c.length === 8 ? `${c.slice(0, 4)}.${c.slice(4, 6)}.${c.slice(6)}` : c);

  /**
   * Audita os produtos. `tabelas`: { ncm, cest, cclasstrib } — os JSON de
   * docs/data (cclasstrib é a tabela já preparada por FiscalCore.tabela()).
   * Devolve { total, produtos: [{...produto, achados}], contagem, avisos }.
   */
  function auditarCadastro(lido, tabelas) {
    const { produtos, colunas } = lido;
    const ncmTab = tabelas && tabelas.ncm ? tabelas.ncm.codigos : null;
    const cestTab = tabelas && tabelas.cest ? tabelas.cest : null;
    const cc = tabelas && tabelas.cclasstrib ? tabelas.cclasstrib : null;
    const segmentosCest = new Set(cestTab ? cestTab.segmentos : []);
    const porPrefixo = indiceCest(cestTab);
    const avisos = [];
    if (colunas.cest == null) avisos.push('A planilha não tem a coluna CEST: o CEST não foi conferido.');
    if (colunas.unidade == null || colunas.unidade_tributavel == null) avisos.push('A planilha não tem as colunas de unidade comercial e unidade tributável: as unidades não foram conferidas.');
    if (colunas.cclasstrib == null) avisos.push('A planilha não tem a coluna cClassTrib. Com a reforma tributária, todo produto vai precisar da classificação tributária do IBS e da CBS.');
    if (!cestTab) avisos.push('A tabela de CEST não carregou: o CEST não foi conferido contra o NCM.');
    const versaoNcm = tabelas && tabelas.ncm ? tabelas.ncm.versao : '';

    const cestsDoNcm = (ncm) => {
      const achados = new Set();
      for (let n = ncm.length; n >= 2; n--) (porPrefixo.get(ncm.slice(0, n)) || []).forEach((c) => achados.add(c));
      return [...achados];
    };

    const auditados = produtos.map((p) => {
      const achados = [];
      const add = (severidade, campo, mensagem, como_corrigir) => achados.push({ severidade, campo, mensagem, como_corrigir });
      const ncm = digitos(p.ncm);

      // NCM
      if (!ncm) {
        add('corrigir', 'NCM', 'Produto sem NCM.', 'Informe o NCM de 8 dígitos do produto. Sem ele a NF-e é rejeitada (778).');
      } else if (ncm === '00') {
        add('conferir', 'NCM', 'NCM "00" só vale para serviço.', 'Se for mercadoria, informe o NCM de 8 dígitos.');
      } else if (ncm.length !== 8) {
        add('corrigir', 'NCM', `NCM "${p.ncm}" com ${ncm.length} dígitos.`, 'O NCM tem 8 dígitos. Confira se não faltou ou sobrou algum.');
      } else if (ncmTab && !ncmTab[ncm]) {
        add('corrigir', 'NCM', `NCM ${formatarNcm(ncm)} não existe na tabela NCM vigente${versaoNcm ? ` (${versaoNcm.toLowerCase()})` : ''}.`,
          'Reclassifique o produto com um NCM vigente. A NF-e com NCM inexistente é rejeitada (778).');
      }

      // CEST
      const cestBruto = texto(p.cest);
      const cest = digitos(cestBruto);
      if (colunas.cest != null && cestBruto) {
        if (cest.length !== 7) {
          add('corrigir', 'CEST', `CEST "${cestBruto}" com ${cest.length} dígitos.`, 'O CEST tem 7 dígitos (SS.III.DD).');
        } else if (cestTab) {
          const e = cestTab.cest[cest];
          if (e) {
            if (ncm.length === 8 && e.ncm.length && !e.ncm.some((pref) => ncm.startsWith(pref))) {
              const esperado = e.ncm.slice(0, 6).map(formatarNcm).join(', ') + (e.ncm.length > 6 ? '…' : '');
              const sugestao = cestsDoNcm(ncm).slice(0, 3).map(formatarCest);
              add('corrigir', 'CEST', `CEST ${formatarCest(cest)} ("${e.descricao.slice(0, 90)}") é de NCM ${esperado}, e o produto tem NCM ${formatarNcm(ncm)}.`,
                sugestao.length ? `Confira o NCM. Para este NCM a lista traz o CEST ${sugestao.join(' ou ')}.` : 'Confira o NCM ou o CEST. Para este NCM a lista não traz CEST.');
            }
          } else if (segmentosCest.has(cest.slice(0, 2))) {
            add('conferir', 'CEST', `CEST ${formatarCest(cest)} não consta na lista oficial usada (${cestTab.fonte.split(' — ')[0]}).`,
              'Confira se o código existe no Convênio ICMS 142/2018 e se não foi substituído.');
          }
        }
      } else if (colunas.cest != null && ncm.length === 8 && cestTab) {
        const candidatos = cestsDoNcm(ncm);
        if (candidatos.length) {
          add('conferir', 'CEST', `Produto sem CEST, mas o NCM ${formatarNcm(ncm)} aparece na lista da substituição tributária (CEST ${candidatos.slice(0, 3).map(formatarCest).join(', ')}).`,
            'Se o produto está sujeito à ST ou à antecipação na sua UF, informe o CEST. Sem ele a NF-e com ST é rejeitada (806).');
        }
      }

      // Unidades
      if (colunas.unidade != null && colunas.unidade_tributavel != null) {
        const u = texto(p.unidade).toUpperCase();
        const ut = texto(p.unidade_tributavel).toUpperCase();
        if (u && !ut) add('conferir', 'Unidade tributável', 'Produto sem unidade tributável.', 'Informe a unidade tributável (uTrib). Na maioria dos casos é a mesma unidade comercial.');
        else if (u && ut && u !== ut) {
          add('conferir', 'Unidade tributável', `Unidade comercial ${u} e unidade tributável ${ut} diferentes.`,
            'Confira o fator de conversão: na nota, quantidade e valor unitário tributáveis (qTrib e vUnTrib) precisam bater com o total do item.');
        }
      }

      // cClassTrib × CST do IBS/CBS
      if (colunas.cclasstrib != null) {
        const ccBruto = texto(p.cclasstrib);
        const cst = digitos(p.cst_ibscbs);
        if (!ccBruto) {
          add('conferir', 'cClassTrib', 'Produto sem cClassTrib.', 'Com a reforma, informe a classificação tributária do IBS e da CBS (tabela da aba Reforma tributária).');
        } else if (cc) {
          const codigo = digitos(ccBruto).padStart(6, '0');
          const item = cc.porCodigo.get(codigo);
          if (!item) {
            add('corrigir', 'cClassTrib', `cClassTrib ${ccBruto} não existe na tabela oficial (${cc.versao}).`, 'Escolha um código da tabela de classificação tributária do IBS e da CBS (rejeição 1023).');
          } else if (cst && cst.padStart(3, '0') !== item.cst) {
            add('corrigir', 'cClassTrib', `cClassTrib ${codigo} pertence ao CST ${item.cst}, e o produto tem CST ${cst.padStart(3, '0')}.`,
              `Use o CST ${item.cst} com esse cClassTrib, ou escolha um cClassTrib do CST ${cst.padStart(3, '0')} (rejeição 1024).`);
          } else if (!cst && colunas.cst_ibscbs != null) {
            add('conferir', 'CST do IBS/CBS', `Produto sem CST do IBS/CBS; o cClassTrib ${codigo} pede o CST ${item.cst}.`, `Informe o CST ${item.cst}.`);
          }
        }
      }
      return { ...p, achados };
    });

    const comCorrigir = auditados.filter((p) => p.achados.some((a) => a.severidade === 'corrigir')).length;
    const soConferir = auditados.filter((p) => p.achados.length && !p.achados.some((a) => a.severidade === 'corrigir')).length;
    const porCampo = {};
    auditados.forEach((p) => p.achados.forEach((a) => { porCampo[a.campo] = (porCampo[a.campo] || 0) + 1; }));
    return {
      total: auditados.length,
      produtos: auditados,
      contagem: { corrigir: comCorrigir, conferir: soConferir, ok: auditados.length - comCorrigir - soConferir },
      porCampo,
      avisos
    };
  }

  return { lerCadastro, auditarCadastro, pareceCadastro, dividirLinha, mapearColunas, formatarNcm, formatarCest };
});
