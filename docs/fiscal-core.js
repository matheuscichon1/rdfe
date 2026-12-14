/*
 * Núcleo fiscal do KMM Sys Revisor automático.
 *
 * Funções puras, sem dependência do navegador, usadas pela página (window.FiscalCore)
 * e pelos testes em Node (module.exports):
 *   - leitura do XML da NF-e/NFC-e (nfeProc, NFe ou infNFe) para um modelo comum;
 *   - conversão do JSON Focus NFe v2 para o mesmo modelo;
 *   - dígitos verificadores: CPF, CNPJ (numérico e alfanumérico), chave de acesso e
 *     Inscrição Estadual das UFs cujo algoritmo foi conferido com exemplos oficiais;
 *   - coerência do CFOP e dos indicadores da operação (regras I08, E12, E16a do MOC);
 *   - auditoria de cálculo por item e dos totais (regras I11 e W do MOC).
 *
 * Cada achado cita a rejeição e a regra de validação oficiais quando existe uma.
 * Quando a conferência é só aritmética (não há rejeição na SEFAZ), o achado sai como
 * "conferir" e diz isso.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.FiscalCore = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const TOL = 0.01;

  // ---------------------------------------------------------------------------
  // Números e textos
  // ---------------------------------------------------------------------------
  function num(v) {
    if (v === undefined || v === null || v === '') return undefined;
    if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
    let s = String(v).trim();
    if (!s) return undefined;
    // "1.234,56" (pt-BR) -> 1234.56 ; "1234.56" fica como está
    if (/,\d{1,10}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    const n = Number(s);
    return Number.isFinite(n) ? n : undefined;
  }
  const has = (v) => v !== undefined && v !== null && !(typeof v === 'number' && Number.isNaN(v));
  const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const differs = (a, b, tol = TOL) => Math.abs(round2(a) - round2(b)) > tol + 1e-9;
  const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
  const onlyDigits = (v) => str(v).replace(/\D/g, '');
  const alnum = (v) => str(v).toUpperCase().replace(/[^0-9A-Z]/g, '');
  function brl(n) {
    if (!has(n)) return '—';
    return (round2(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  // ---------------------------------------------------------------------------
  // Dígitos verificadores
  // ---------------------------------------------------------------------------
  // Valor de cada caractere no CNPJ alfanumérico (IN RFB 2.229/2024): código ASCII − 48.
  const charVal = (c) => c.charCodeAt(0) - 48;

  function mod11Dv(chars, maxWeight) {
    let sum = 0;
    let w = 2;
    for (let i = chars.length - 1; i >= 0; i -= 1) {
      sum += charVal(chars[i]) * w;
      w = w === maxWeight ? 2 : w + 1;
    }
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  }

  function validCpf(v) {
    const d = onlyDigits(v);
    if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
    const calc = (len) => {
      let s = 0;
      for (let i = 0; i < len; i += 1) s += Number(d[i]) * (len + 1 - i);
      const r = (s * 10) % 11;
      return r === 10 ? 0 : r;
    };
    return calc(9) === Number(d[9]) && calc(10) === Number(d[10]);
  }

  function validCnpj(v) {
    const c = alnum(v);
    if (!/^[0-9A-Z]{12}\d{2}$/.test(c)) return false;
    if (/^0{14}$/.test(c) || /^(\d)\1{13}$/.test(c)) return false;
    const dv1 = mod11Dv(c.slice(0, 12), 9);
    const dv2 = mod11Dv(c.slice(0, 12) + dv1, 9);
    return c.slice(12) === `${dv1}${dv2}`;
  }

  // Chave de acesso: 44 posições, DV em módulo 11 (pesos 2 a 9). A partir do CNPJ
  // alfanumérico as posições 7 a 20 podem ter letras; o cálculo usa o mesmo valor
  // ASCII − 48 do CNPJ.
  function parseChave(v) {
    const c = alnum(v);
    if (c.length !== 44) return null;
    return {
      chave: c,
      cUF: c.slice(0, 2),
      aamm: c.slice(2, 6),
      doc: c.slice(6, 20),
      mod: c.slice(20, 22),
      serie: c.slice(22, 25),
      nNF: c.slice(25, 34),
      tpEmis: c.slice(34, 35),
      cNF: c.slice(35, 43),
      cDV: c.slice(43)
    };
  }
  function chaveDv(first43) {
    return mod11Dv(alnum(first43), 9);
  }
  function validChave(v) {
    const p = parseChave(v);
    if (!p || !/^\d{6}[0-9A-Z]{14}\d{24}$/.test(p.chave)) return false;
    return chaveDv(p.chave.slice(0, 43)) === Number(p.cDV);
  }

  const UF_CODES = {
    RO: '11', AC: '12', AM: '13', RR: '14', PA: '15', AP: '16', TO: '17', MA: '21', PI: '22',
    CE: '23', RN: '24', PB: '25', PE: '26', AL: '27', SE: '28', BA: '29', MG: '31', ES: '32',
    RJ: '33', SP: '35', PR: '41', SC: '42', RS: '43', MS: '50', MT: '51', GO: '52', DF: '53'
  };
  const UF_BY_CODE = Object.fromEntries(Object.entries(UF_CODES).map(([uf, c]) => [c, uf]));

  // Inscrição Estadual. Só as UFs cujo algoritmo está conferido com o exemplo
  // oficial publicado pelo SINTEGRA (ver testes); nas demais o resultado é null
  // ("não verificado"), para não acusar erro que a SEFAZ não acusaria.
  const ieDigits = (d, weights) => weights.reduce((s, w, i) => s + Number(d[i]) * w, 0);
  const dv11 = (sum) => { const r = sum % 11; return r < 2 ? 0 : 11 - r; };
  const IE_RULES = {
    SP(d) {
      if (d.length !== 12) return false;
      const d9 = (ieDigits(d, [1, 3, 4, 5, 6, 7, 8, 10]) % 11) % 10;
      const d12 = (ieDigits(d, [3, 2, 10, 9, 8, 7, 6, 5, 4, 3, 2]) % 11) % 10;
      return d9 === Number(d[8]) && d12 === Number(d[11]);
    },
    PR(d) {
      if (d.length !== 10) return false;
      const a = dv11(ieDigits(d, [3, 2, 7, 6, 5, 4, 3, 2]));
      const b = dv11(ieDigits(d, [4, 3, 2, 7, 6, 5, 4, 3, 2]));
      return a === Number(d[8]) && b === Number(d[9]);
    },
    SC(d) {
      if (d.length !== 9) return false;
      return dv11(ieDigits(d, [9, 8, 7, 6, 5, 4, 3, 2])) === Number(d[8]);
    },
    RS(d) {
      if (d.length !== 10) return false;
      let dv = 11 - (ieDigits(d, [2, 9, 8, 7, 6, 5, 4, 3, 2]) % 11);
      if (dv >= 10) dv = 0;
      return dv === Number(d[9]);
    },
    MG(d) {
      if (d.length !== 13) return false;
      const base = `${d.slice(0, 3)}0${d.slice(3, 11)}`;
      let s = 0;
      for (let i = 0; i < 12; i += 1) {
        const p = Number(base[i]) * (i % 2 === 0 ? 1 : 2);
        s += Math.floor(p / 10) + (p % 10);
      }
      const dv1 = (10 - (s % 10)) % 10;
      const dv2 = dv11(ieDigits(d.slice(0, 11) + dv1, [3, 2, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2]));
      return dv1 === Number(d[11]) && dv2 === Number(d[12]);
    }
  };
  /** true = válida, false = inválida, null = UF sem algoritmo conferido aqui. */
  function validIe(ie, uf) {
    const raw = str(ie).toUpperCase();
    if (!raw || raw === 'ISENTO') return true;
    const rule = IE_RULES[str(uf).toUpperCase()];
    if (!rule) return null;
    if (/^P/.test(raw)) return null; // produtor rural de SP: outro formato
    return rule(onlyDigits(raw));
  }

  // ---------------------------------------------------------------------------
  // XML: leitor mínimo, suficiente para o layout da NF-e (sem DTD, sem namespaces úteis)
  // ---------------------------------------------------------------------------
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      // Código fora do Unicode (> 0x10FFFF) fica como veio, em vez de derrubar a leitura.
      return Number.isFinite(code) && code >= 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : m;
    }
    return ENT[e.toLowerCase()] ?? m;
  });

  function parseXml(text) {
    const src = String(text || '');
    const rootNode = { name: '#root', attrs: {}, children: [], text: '' };
    const stack = [rootNode];
    const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<\/\s*([\w:.-]+)\s*>|<\s*([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
    let m;
    while ((m = re.exec(src))) {
      const top = stack[stack.length - 1];
      if (m[1] !== undefined) top.text += m[1];
      else if (m[2]) {
        const name = m[2].replace(/^.*:/, '');
        if (stack.length > 1 && top.name === name) stack.pop();
        else throw new Error(`XML malformado: </${m[2]}> fora de ordem`);
      } else if (m[3]) {
        const node = { name: m[3].replace(/^.*:/, ''), attrs: {}, children: [], text: '' };
        for (const a of (m[4] || '').matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
          node.attrs[a[1].replace(/^.*:/, '')] = decode(a[3] ?? a[4] ?? '');
        }
        top.children.push(node);
        if (!m[5]) {
          // NF-e real não passa de ~10 níveis; limita para a busca recursiva não estourar a pilha.
          if (stack.length > 256) throw new Error('XML malformado: aninhamento profundo demais');
          stack.push(node);
        }
      } else if (m[6] !== undefined) {
        top.text += decode(m[6]);
      }
    }
    if (stack.length !== 1) throw new Error(`XML malformado: <${stack[stack.length - 1].name}> sem fechamento`);
    return rootNode;
  }
  const child = (n, name) => (n ? n.children.find((c) => c.name === name) : undefined);
  const children = (n, name) => (n ? n.children.filter((c) => c.name === name) : []);
  function find(n, name) {
    if (!n) return undefined;
    for (const c of n.children) {
      if (c.name === name) return c;
      const r = find(c, name);
      if (r) return r;
    }
    return undefined;
  }
  const txt = (n, name) => { const c = child(n, name); return c ? c.text.trim() : undefined; };
  // Primeiro filho cujo nome começa com o prefixo (ex.: ICMS00, ICMSSN102, PISAliq)
  const childByPrefix = (n, prefix) => (n ? n.children.find((c) => c.name.startsWith(prefix)) : undefined);

  function looksLikeNFeXml(text) {
    const t = String(text || '').trim();
    return t.startsWith('<') && /<\s*(?:\w+:)?(?:nfeProc|NFe|infNFe)\b/.test(t);
  }

  function modelFromXml(text) {
    const doc = parseXml(text);
    const inf = find(doc, 'infNFe');
    if (!inf) throw new Error('XML sem o grupo infNFe: não é uma NF-e/NFC-e.');
    const ide = child(inf, 'ide');
    const emit = child(inf, 'emit');
    const dest = child(inf, 'dest');
    const tot = find(child(inf, 'total'), 'ICMSTot');
    const transp = child(inf, 'transp');
    const prot = find(doc, 'infProt');
    const enderEmit = child(emit, 'enderEmit');
    const enderDest = child(dest, 'enderDest');

    const itens = children(inf, 'det').map((det, i) => {
      const prod = child(det, 'prod');
      const imp = child(det, 'imposto');
      const icmsWrap = child(imp, 'ICMS');
      const icmsG = icmsWrap && icmsWrap.children[0];
      const ipiTrib = child(child(imp, 'IPI'), 'IPITrib');
      const pisG = childByPrefix(child(imp, 'PIS'), 'PIS');
      const cofG = childByPrefix(child(imp, 'COFINS'), 'COFINS');
      const ii = child(imp, 'II');
      const ibscbs = child(imp, 'IBSCBS');
      const gIbs = find(ibscbs, 'gIBSCBS');
      return {
        n: Number(det.attrs.nItem) || i + 1,
        cfop: txt(prod, 'CFOP'),
        ncm: txt(prod, 'NCM'),
        cest: txt(prod, 'CEST'),
        qCom: num(txt(prod, 'qCom')),
        vUnCom: num(txt(prod, 'vUnCom')),
        vProd: num(txt(prod, 'vProd')),
        vDesc: num(txt(prod, 'vDesc')),
        vFrete: num(txt(prod, 'vFrete')),
        vSeg: num(txt(prod, 'vSeg')),
        vOutro: num(txt(prod, 'vOutro')),
        indTot: txt(prod, 'indTot'),
        temICMS: !!icmsWrap,
        temISSQN: !!child(imp, 'ISSQN'),
        temDI: children(prod, 'DI').length > 0,
        temIPI: !!child(imp, 'IPI'),
        temII: !!ii,
        veiculoFatDireto: txt(find(prod, 'veicProd'), 'tpOp') === '2',
        temDPI: !!find(prod, 'nDPI'),
        vPISST: num(txt(child(imp, 'PISST'), 'vPIS')),
        vCOFINSST: num(txt(child(imp, 'COFINSST'), 'vCOFINS')),
        icms: icmsG ? {
          grupo: icmsG.name,
          cst: txt(icmsG, 'CST') || txt(icmsG, 'CSOSN'),
          vBC: num(txt(icmsG, 'vBC')),
          pICMS: num(txt(icmsG, 'pICMS')),
          vICMS: num(txt(icmsG, 'vICMS')),
          pRedBC: num(txt(icmsG, 'pRedBC')),
          vBCST: num(txt(icmsG, 'vBCST')),
          pICMSST: num(txt(icmsG, 'pICMSST')),
          vICMSST: num(txt(icmsG, 'vICMSST')),
          pMVAST: num(txt(icmsG, 'pMVAST')),
          pRedBCST: num(txt(icmsG, 'pRedBCST')),
          vICMSDeson: num(txt(icmsG, 'vICMSDeson')),
          vFCPST: num(txt(icmsG, 'vFCPST'))
        } : undefined,
        ipi: ipiTrib ? { cst: txt(ipiTrib, 'CST'), vBC: num(txt(ipiTrib, 'vBC')), aliq: num(txt(ipiTrib, 'pIPI')), valor: num(txt(ipiTrib, 'vIPI')) } : undefined,
        pis: pisG ? { cst: txt(pisG, 'CST'), vBC: num(txt(pisG, 'vBC')), aliq: num(txt(pisG, 'pPIS')), valor: num(txt(pisG, 'vPIS')) } : undefined,
        cofins: cofG ? { cst: txt(cofG, 'CST'), vBC: num(txt(cofG, 'vBC')), aliq: num(txt(cofG, 'pCOFINS')), valor: num(txt(cofG, 'vCOFINS')) } : undefined,
        vII: ii ? num(txt(ii, 'vII')) : undefined,
        ibscbs: ibscbs ? {
          cst: txt(ibscbs, 'CST'),
          cClassTrib: txt(ibscbs, 'cClassTrib'),
          vBC: num(txt(gIbs, 'vBC')),
          pCBS: num(txt(find(gIbs, 'gCBS'), 'pCBS')),
          vCBS: num(txt(find(gIbs, 'gCBS'), 'vCBS')),
          pIBSUF: num(txt(find(gIbs, 'gIBSUF'), 'pIBSUF')),
          vIBSUF: num(txt(find(gIbs, 'gIBSUF'), 'vIBSUF')),
          pIBSMun: num(txt(find(gIbs, 'gIBSMun'), 'pIBSMun')),
          vIBSMun: num(txt(find(gIbs, 'gIBSMun'), 'vIBSMun')),
          // Com redução de alíquota (gRed), o valor usa a alíquota efetiva
          pCBSEfet: num(txt(child(find(gIbs, 'gCBS'), 'gRed'), 'pAliqEfet')),
          pIBSUFEfet: num(txt(child(find(gIbs, 'gIBSUF'), 'gRed'), 'pAliqEfet')),
          pIBSMunEfet: num(txt(child(find(gIbs, 'gIBSMun'), 'gRed'), 'pAliqEfet'))
        } : undefined
      };
    });

    const T = (k) => num(txt(tot, k));
    const idAttr = str(inf.attrs.Id).replace(/^NFe/i, '');
    return {
      origem: 'xml',
      chave: idAttr || undefined,
      chaveProtocolo: txt(prot, 'chNFe'),
      cStat: txt(prot, 'cStat'),
      xMotivo: txt(prot, 'xMotivo'),
      nProt: txt(prot, 'nProt'),
      dhRecbto: txt(prot, 'dhRecbto'),
      ide: {
        cUF: txt(ide, 'cUF'),
        mod: txt(ide, 'mod'),
        serie: txt(ide, 'serie'),
        nNF: txt(ide, 'nNF'),
        dhEmi: txt(ide, 'dhEmi'),
        tpNF: txt(ide, 'tpNF'),
        idDest: txt(ide, 'idDest'),
        finNFe: txt(ide, 'finNFe'),
        indFinal: txt(ide, 'indFinal'),
        indPres: txt(ide, 'indPres'),
        tpEmis: txt(ide, 'tpEmis'),
        tpAmb: txt(ide, 'tpAmb'),
        cNF: txt(ide, 'cNF'),
        cDV: txt(ide, 'cDV'),
        natOp: txt(ide, 'natOp')
      },
      modFrete: txt(transp, 'modFrete'),
      refs: {
        total: children(ide, 'NFref').length,
        refNFe: children(ide, 'NFref').map((r) => txt(r, 'refNFe')).filter(Boolean),
        refECF: children(ide, 'NFref').some((r) => !!child(r, 'refECF'))
      },
      emit: {
        cnpj: txt(emit, 'CNPJ'),
        cpf: txt(emit, 'CPF'),
        ie: txt(emit, 'IE'),
        crt: txt(emit, 'CRT'),
        uf: txt(enderEmit, 'UF'),
        nome: txt(emit, 'xNome')
      },
      dest: dest ? {
        cnpj: txt(dest, 'CNPJ'),
        cpf: txt(dest, 'CPF'),
        idEstrangeiro: txt(dest, 'idEstrangeiro'),
        ie: txt(dest, 'IE'),
        indIEDest: txt(dest, 'indIEDest'),
        uf: txt(enderDest, 'UF'),
        nome: txt(dest, 'xNome'),
        logradouro: txt(enderDest, 'xLgr'),
        numero: txt(enderDest, 'nro'),
        bairro: txt(enderDest, 'xBairro'),
        municipio: txt(enderDest, 'xMun'),
        codigoMunicipio: txt(enderDest, 'cMun'),
        cep: txt(enderDest, 'CEP'),
        email: txt(dest, 'email')
      } : undefined,
      itens,
      total: tot ? {
        vBC: T('vBC'), vICMS: T('vICMS'), vICMSDeson: T('vICMSDeson'), vFCPST: T('vFCPST'),
        vBCST: T('vBCST'), vST: T('vST'), vProd: T('vProd'), vFrete: T('vFrete'), vSeg: T('vSeg'),
        vDesc: T('vDesc'), vII: T('vII'), vIPI: T('vIPI'), vIPIDevol: T('vIPIDevol'), vPIS: T('vPIS'),
        vCOFINS: T('vCOFINS'), vOutro: T('vOutro'), vNF: T('vNF'), vICMSMonoReten: T('vICMSMonoReten'),
        vServ: num(txt(find(child(inf, 'total'), 'ISSQNtot'), 'vServ'))
      } : undefined,
      totalIbsCbs: (() => {
        const t = find(child(inf, 'total'), 'IBSCBSTot');
        if (!t) return undefined;
        const gIBS = child(t, 'gIBS');
        return {
          vBC: num(txt(t, 'vBCIBSCBS')),
          vIBSUF: num(txt(child(gIBS, 'gIBSUF'), 'vIBSUF')),
          vIBSMun: num(txt(child(gIBS, 'gIBSMun'), 'vIBSMun')),
          vIBS: num(txt(gIBS, 'vIBS')),
          vCBS: num(txt(child(t, 'gCBS'), 'vCBS'))
        };
      })()
    };
  }

  // ---------------------------------------------------------------------------
  // JSON Focus NFe v2 -> modelo comum
  // ---------------------------------------------------------------------------
  function modelFromFocus(o) {
    const g = (...keys) => { for (const k of keys) if (o && o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return undefined; };
    const items = Array.isArray(o.items) ? o.items : Array.isArray(o.itens) ? o.itens : [];
    const itens = items.map((it, i) => {
      const f = (...keys) => { for (const k of keys) if (it[k] !== undefined && it[k] !== null && it[k] !== '') return it[k]; return undefined; };
      const cst = str(f('icms_situacao_tributaria', 'cst', 'csosn'));
      return {
        n: Number(f('numero_item')) || i + 1,
        cfop: str(f('cfop')) || undefined,
        ncm: str(f('codigo_ncm', 'ncm')) || undefined,
        cest: str(f('cest')) || undefined,
        qCom: num(f('quantidade_comercial', 'quantidade')),
        vUnCom: num(f('valor_unitario_comercial', 'valor_unitario')),
        vProd: num(f('valor_bruto')),
        vDesc: num(f('valor_desconto')),
        vFrete: num(f('valor_frete')),
        vSeg: num(f('valor_seguro')),
        vOutro: num(f('valor_outras_despesas')),
        indTot: str(f('inclui_no_total')) || undefined,
        temICMS: !!cst,
        temISSQN: has(f('issqn_aliquota', 'issqn_valor', 'issqn_base_calculo')),
        icms: cst ? {
          cst,
          vBC: num(f('icms_base_calculo')),
          pICMS: num(f('icms_aliquota')),
          vICMS: num(f('icms_valor')),
          pRedBC: num(f('icms_reducao_base_calculo')),
          vBCST: num(f('icms_base_calculo_st')),
          pICMSST: num(f('icms_aliquota_st')),
          vICMSST: num(f('icms_valor_st')),
          pMVAST: num(f('icms_margem_valor_adicionado_st')),
          pRedBCST: num(f('icms_reducao_base_calculo_st')),
          vICMSDeson: num(f('icms_valor_desonerado')),
          vFCPST: num(f('fcp_valor_st'))
        } : undefined,
        ipi: has(f('ipi_situacao_tributaria', 'ipi_valor')) ? { cst: str(f('ipi_situacao_tributaria')), vBC: num(f('ipi_base_calculo')), aliq: num(f('ipi_aliquota')), valor: num(f('ipi_valor')) } : undefined,
        pis: has(f('pis_situacao_tributaria', 'pis_valor')) ? { cst: str(f('pis_situacao_tributaria')), vBC: num(f('pis_base_calculo')), aliq: num(f('pis_aliquota_porcentual')), valor: num(f('pis_valor')) } : undefined,
        cofins: has(f('cofins_situacao_tributaria', 'cofins_valor')) ? { cst: str(f('cofins_situacao_tributaria')), vBC: num(f('cofins_base_calculo')), aliq: num(f('cofins_aliquota_porcentual')), valor: num(f('cofins_valor')) } : undefined,
        vII: num(f('ii_valor'))
      };
    });
    const dest = o.destinatario && typeof o.destinatario === 'object' ? o.destinatario : o;
    const d = (...keys) => { for (const k of keys) if (dest[k] !== undefined && dest[k] !== null && dest[k] !== '') return dest[k]; return undefined; };
    const T = (k) => num(g(k));
    const totalKeys = ['valor_produtos', 'valor_total', 'icms_base_calculo', 'icms_valor_total', 'icms_base_calculo_st', 'icms_valor_total_st', 'valor_ipi', 'valor_pis', 'valor_cofins', 'valor_frete', 'valor_seguro', 'valor_desconto', 'valor_outras_despesas'];
    return {
      origem: 'json',
      chave: str(g('chave_nfe', 'chave')) || undefined,
      ide: {
        mod: str(g('modelo')) || '55',
        tpNF: str(g('tipo_documento')) || undefined,
        idDest: str(g('local_destino')) || undefined,
        finNFe: str(g('finalidade_emissao')) || undefined,
        indFinal: str(g('consumidor_final')) || undefined,
        indPres: str(g('presenca_comprador')) || undefined,
        natOp: str(g('natureza_operacao')) || undefined
      },
      modFrete: str(g('modalidade_frete')) || undefined,
      emit: {
        cnpj: str(g('cnpj_emitente')) || undefined,
        cpf: str(g('cpf_emitente')) || undefined,
        ie: str(g('inscricao_estadual_emitente')) || undefined,
        uf: str(g('uf_emitente')).toUpperCase() || undefined
      },
      dest: {
        cnpj: str(d('cnpj_destinatario')) || undefined,
        cpf: str(d('cpf_destinatario')) || undefined,
        idEstrangeiro: str(d('id_estrangeiro_destinatario')) || undefined,
        ie: str(d('inscricao_estadual_destinatario')) || undefined,
        indIEDest: str(d('indicador_inscricao_estadual_destinatario')) || undefined,
        uf: str(d('uf_destinatario')).toUpperCase() || undefined
      },
      itens,
      total: totalKeys.some((k) => has(num(g(k)))) ? {
        vProd: T('valor_produtos'), vNF: T('valor_total'), vBC: T('icms_base_calculo'),
        vICMS: T('icms_valor_total'), vBCST: T('icms_base_calculo_st'), vST: T('icms_valor_total_st'),
        vIPI: T('valor_ipi'), vPIS: T('valor_pis'), vCOFINS: T('valor_cofins'), vFrete: T('valor_frete'),
        vSeg: T('valor_seguro'), vDesc: T('valor_desconto'), vOutro: T('valor_outras_despesas'),
        vICMSDeson: T('icms_valor_total_desonerado'), vII: T('valor_total_ii')
      } : undefined
    };
  }

  /**
   * Converte o modelo (vindo do XML) no formato Focus NFe v2, para que as
   * validações de preenchimento já existentes na página também rodem sobre o XML.
   */
  function modelToFocus(m) {
    const o = {
      natureza_operacao: m.ide.natOp,
      tipo_documento: m.ide.tpNF,
      local_destino: m.ide.idDest,
      finalidade_emissao: m.ide.finNFe,
      consumidor_final: m.ide.indFinal,
      presenca_comprador: m.ide.indPres,
      modalidade_frete: m.modFrete,
      cnpj_emitente: m.emit.cnpj,
      cpf_emitente: m.emit.cpf,
      inscricao_estadual_emitente: m.emit.ie,
      uf_emitente: m.emit.uf,
      nome_emitente: m.emit.nome
    };
    if (m.dest) {
      Object.assign(o, {
        cnpj_destinatario: m.dest.cnpj,
        cpf_destinatario: m.dest.cpf,
        id_estrangeiro_destinatario: m.dest.idEstrangeiro,
        nome_destinatario: m.dest.nome,
        inscricao_estadual_destinatario: m.dest.ie,
        indicador_inscricao_estadual_destinatario: m.dest.indIEDest,
        uf_destinatario: m.dest.uf,
        logradouro_destinatario: m.dest.logradouro,
        numero_destinatario: m.dest.numero,
        bairro_destinatario: m.dest.bairro,
        municipio_destinatario: m.dest.municipio,
        codigo_municipio_destinatario: m.dest.codigoMunicipio,
        cep_destinatario: m.dest.cep,
        email_destinatario: m.dest.email
      });
    }
    o.items = m.itens.map((it) => ({
      numero_item: it.n,
      cfop: it.cfop,
      codigo_ncm: it.ncm,
      cest: it.cest,
      quantidade_comercial: it.qCom,
      valor_unitario_comercial: it.vUnCom,
      valor_bruto: it.vProd,
      icms_situacao_tributaria: it.icms && it.icms.cst
    }));
    if (m.total) o.valor_total = m.total.vNF;
    Object.keys(o).forEach((k) => o[k] === undefined && delete o[k]);
    return o;
  }

  // ---------------------------------------------------------------------------
  // Regras
  // ---------------------------------------------------------------------------
  function finding(f) {
    return {
      severidade: 'corrigir',
      tela: 'nfe',
      ...f
    };
  }
  const regra = (codigo, id) => ({ codigo, regra: id, fonte: `Rejeição ${codigo} · regra ${id} (MOC / NT vigente)` });

  function checkCadastro(m) {
    const out = [];
    const emitDoc = m.emit.cnpj || m.emit.cpf;
    if (m.emit.cnpj && !validCnpj(m.emit.cnpj)) {
      out.push(finding({ ...regra('207', 'C02-10'), tela: 'sede', campo: 'CNPJ do emitente', mensagem: `O CNPJ ${m.emit.cnpj} tem dígito verificador inválido.`, como_corrigir: 'Corrija o CNPJ no cadastro da Sede (os dois últimos dígitos não conferem).' }));
    }
    if (m.emit.ie) {
      const ok = validIe(m.emit.ie, m.emit.uf);
      if (ok === false) {
        out.push(finding({ ...regra('209', 'C17-20'), tela: 'sede', campo: 'IE do emitente', mensagem: `A Inscrição Estadual ${m.emit.ie} não é válida para ${m.emit.uf} (tamanho ou dígito verificador).`, como_corrigir: `Confira a IE da Sede no cadastro do SINTEGRA/SEFAZ-${m.emit.uf}.` }));
      }
    }
    const d = m.dest;
    if (d) {
      if (d.cnpj && !validCnpj(d.cnpj)) {
        out.push(finding({ ...regra('208', 'E02-10'), tela: 'cliente', campo: 'CNPJ do destinatário', mensagem: `O CNPJ ${d.cnpj} tem dígito verificador inválido.`, como_corrigir: 'Corrija o CNPJ no cadastro do cliente.' }));
      }
      if (d.cpf && !validCpf(d.cpf)) {
        out.push(finding({ codigo: '237', regra: 'E03-10', fonte: 'Rejeição 237 · CPF do destinatário inválido (MOC)', tela: 'cliente', campo: 'CPF do destinatário', mensagem: `O CPF ${d.cpf} tem dígito verificador inválido.`, como_corrigir: 'Corrija o CPF no cadastro do cliente.' }));
      }
      if (d.cnpj && m.emit.cnpj && alnum(d.cnpj) === alnum(m.emit.cnpj)) {
        out.push(finding({ ...regra('220', 'E02-20'), tela: 'cliente', campo: 'CNPJ do destinatário', mensagem: 'O destinatário tem o mesmo CNPJ do emitente.', como_corrigir: 'Transferências são entre estabelecimentos diferentes (CNPJ com filial diferente). Confira o cliente escolhido.' }));
      }
      if (d.ie && d.indIEDest === '1') {
        const ok = validIe(d.ie, d.uf);
        if (ok === false) {
          out.push(finding({ ...regra('210', 'E17-50'), tela: 'cliente', campo: 'IE do destinatário', mensagem: `A Inscrição Estadual ${d.ie} não é válida para ${d.uf} (tamanho ou dígito verificador).`, como_corrigir: `Confira a IE do cliente no SINTEGRA/SEFAZ-${d.uf}.` }));
        }
      }
    }
    // Chave de acesso
    if (m.chave) {
      const p = parseChave(m.chave);
      if (!p) {
        out.push(finding({ campo: 'Chave de acesso', mensagem: `A chave de acesso tem ${alnum(m.chave).length} posições; o padrão são 44.`, fonte: 'MOC, leiaute da chave de acesso' }));
      } else {
        if (!validChave(p.chave)) {
          out.push(finding({ codigo: '236', regra: 'P12-10', fonte: 'Rejeição 236 · dígito verificador da chave inválido (MOC)', campo: 'Chave de acesso', mensagem: `O dígito verificador da chave é ${p.cDV}, mas o cálculo dá ${chaveDv(p.chave.slice(0, 43))}.`, como_corrigir: 'A chave é gerada pelo emissor: reemita a nota para recalcular a chave.' }));
        }
        const coerencia = [];
        if (m.ide.mod && p.mod !== m.ide.mod) coerencia.push(`modelo ${p.mod} na chave × ${m.ide.mod} no ide`);
        if (m.ide.cUF && p.cUF !== m.ide.cUF) coerencia.push(`cUF ${p.cUF} na chave × ${m.ide.cUF} no ide`);
        if (m.ide.nNF && Number(p.nNF) !== Number(m.ide.nNF)) coerencia.push(`número ${Number(p.nNF)} na chave × ${m.ide.nNF} no ide`);
        if (m.ide.serie && Number(p.serie) !== Number(m.ide.serie)) coerencia.push(`série ${Number(p.serie)} na chave × ${m.ide.serie} no ide`);
        if (emitDoc && alnum(emitDoc).padStart(14, '0') !== p.doc) coerencia.push('CNPJ/CPF da chave diferente do emitente');
        if (m.emit.uf && UF_CODES[m.emit.uf] && p.cUF !== UF_CODES[m.emit.uf]) coerencia.push(`cUF ${p.cUF} (${UF_BY_CODE[p.cUF] || '?'}) diferente da UF do emitente (${m.emit.uf})`);
        if (coerencia.length) {
          out.push(finding({ codigo: '502', regra: 'A03-10', fonte: 'Rejeição 502 · chave de acesso difere da concatenação dos campos (MOC)', campo: 'Chave de acesso', mensagem: `A chave não bate com os dados da nota: ${coerencia.join('; ')}.`, como_corrigir: 'Reemita a nota: a chave é montada a partir de UF, data, CNPJ, modelo, série e número.' }));
        }
      }
    }
    if (m.chaveProtocolo && m.chave && alnum(m.chaveProtocolo) !== alnum(m.chave)) {
      out.push(finding({ severidade: 'conferir', campo: 'Protocolo', mensagem: 'A chave do protocolo de autorização é diferente da chave da nota.', fonte: 'Conferência do XML (nfeProc)' }));
    }
    return out;
  }

  // União das listas de CFOP aceitas na NFC-e nas versões vigentes da regra I08-150.
  const NFCE_CFOPS = new Set(['5101', '5102', '5103', '5104', '5115', '5401', '5403', '5405', '5653', '5656', '5667', '5910', '5933', '5949', '5002']);

  function checkOperacao(m) {
    const out = [];
    const { tpNF, idDest, indFinal, indPres } = m.ide;
    const mod = m.ide.mod || '55';
    const d = m.dest || {};
    const ufE = str(m.emit.uf).toUpperCase();
    const ufD = str(d.uf).toUpperCase();
    const emitDoc = alnum(m.emit.cnpj || m.emit.cpf);
    const destDoc = alnum(d.cnpj || d.cpf);

    if (d.indIEDest === '9' && tpNF === '1' && idDest && idDest !== '3' && indFinal && indFinal !== '1') {
      out.push(finding({ ...regra('696', 'E16a-40'), tela: 'nfe', campo: 'Consumidor final', mensagem: 'Destinatário não contribuinte (indIEDest=9) em saída que não está marcada como operação com consumidor final.', como_corrigir: 'Marque "Consumidor final" (indFinal=1) ou corrija o indicador de IE do cliente.' }));
    }
    if (mod === '55' && idDest === '1' && indFinal === '0' && ufE && ufD && ufD !== 'EX' && ufE !== ufD) {
      out.push(finding({ ...regra('773', tpNF === '0' ? 'E12-60' : 'E12-40'), campo: 'Tipo de operação', mensagem: `Operação marcada como interna (idDest=1), sem consumidor final, mas a UF do destinatário (${ufD}) é diferente da UF do emitente (${ufE}).`, como_corrigir: 'Use operação interestadual (idDest=2) e CFOP 6xxx/2xxx, ou confira a UF do cliente. Exceção: UFCons igual à UF do emitente.' }));
    }
    if (mod === '55' && idDest === '1' && d.indIEDest === '1' && ufE && ufD && ufD !== 'EX' && ufE !== ufD && !(indPres === '1' && m.modFrete === '9')) {
      out.push(finding({ ...regra('521', 'I08-70'), campo: 'Tipo de operação', mensagem: `Operação interna com destinatário contribuinte de outra UF (${ufE} → ${ufD}).`, como_corrigir: 'Para cliente contribuinte de outra UF use operação interestadual (idDest=2) com CFOP 6xxx. Exceções: UFCons igual à UF do emitente, ou venda presencial sem frete.' }));
    }

    const vistos = new Set();
    m.itens.forEach((it) => {
      const c = onlyDigits(it.cfop);
      if (c.length !== 4) return;
      const ini = c[0];
      const add = (key, f) => { if (vistos.has(key)) return; vistos.add(key); out.push(finding({ tela: 'tabela2', campo: `CFOP ${c}`, item: it.n, ...f })); };
      if (tpNF === '1' && '123'.includes(ini)) add(`518-${c}`, { ...regra('518', 'I08-10'), mensagem: `CFOP de entrada (${c}) em nota de saída (tpNF=1).`, como_corrigir: 'Use o CFOP de saída equivalente (5xxx, 6xxx ou 7xxx) ou emita como nota de entrada.' });
      if (tpNF === '0' && '567'.includes(ini)) add(`519-${c}`, { ...regra('519', 'I08-20'), mensagem: `CFOP de saída (${c}) em nota de entrada (tpNF=0).`, como_corrigir: 'Use o CFOP de entrada equivalente (1xxx, 2xxx ou 3xxx) ou emita como nota de saída.' });
      if ('37'.includes(ini) && idDest && idDest !== '3') add(`731-${c}`, { ...regra('731', 'I08-30'), mensagem: `CFOP de operação com o exterior (${c}) e operação não marcada como exterior (idDest=${idDest}).`, como_corrigir: 'Marque a operação como "com exterior" (idDest=3) ou use CFOP interno/interestadual.' });
      if ('26'.includes(ini) && idDest && idDest !== '2') add(`732-${c}`, { ...regra('732', 'I08-40'), mensagem: `CFOP interestadual (${c}) e operação marcada como ${idDest === '1' ? 'interna' : 'exterior'} (idDest=${idDest}).`, como_corrigir: 'Ajuste o tipo de operação para interestadual (idDest=2) ou use o CFOP interno equivalente (5xxx/1xxx).' });
      if ('15'.includes(ini) && idDest && idDest !== '1') add(`733-${c}`, { ...regra('733', 'I08-50'), mensagem: `CFOP de operação interna (${c}) e operação marcada como ${idDest === '2' ? 'interestadual' : 'exterior'} (idDest=${idDest}).`, como_corrigir: 'Ajuste o tipo de operação para interna (idDest=1) ou use o CFOP interestadual equivalente (6xxx/2xxx).' });
      if ('37'.includes(ini) && ufD && ufD !== 'EX') add(`520-${c}`, { ...regra('520', 'I08-60'), mensagem: `CFOP de operação com o exterior (${c}) e UF do destinatário ${ufD} (o esperado é EX).`, como_corrigir: 'No cadastro do cliente estrangeiro a UF deve ser EX.' });
      if ('26'.includes(ini) && ufE && ufD && ufE === ufD && emitDoc && destDoc && emitDoc !== destDoc) add(`523-${c}`, { ...regra('523', 'I08-90'), mensagem: `CFOP interestadual (${c}) com emitente e destinatário na mesma UF (${ufE}).`, como_corrigir: 'Use o CFOP interno equivalente (5xxx/1xxx). Exceção: UFCons informada com UF diferente da do emitente.' });
      if ('37'.includes(ini)) {
        const ncm = onlyDigits(it.ncm);
        if (ncm.length !== 8 && ncm !== '00') add(`524-${it.n}`, { ...regra('524', 'I08-100'), mensagem: `Item ${it.n}: CFOP de exterior exige NCM completo (8 posições); informado "${it.ncm || 'vazio'}".`, como_corrigir: 'Informe o NCM completo do produto (Tabela 2).' });
      }
      if (mod === '65' && !NFCE_CFOPS.has(c)) add(`725-${c}`, { ...regra('725', 'I08-150'), mensagem: `NFC-e com CFOP ${c}: a NFC-e só aceita CFOPs de venda a consumidor (${[...NFCE_CFOPS].join(', ')}).`, como_corrigir: 'Para essa operação emita NF-e (modelo 55).' });
      if (idDest === '2' && d.idEstrangeiro && c !== '6667') add(`771`, { ...regra('771', 'I08-94'), mensagem: 'Operação interestadual (idDest=2) com destinatário estrangeiro (idEstrangeiro).', como_corrigir: 'Destinatário estrangeiro é operação com exterior (idDest=3, UF EX). Exceção: CFOP 6667.' });
      if (m.origem === 'xml' && mod === '55' && ini === '3') {
        if (!['3201', '3202', '3503', '3553'].includes(c) && !it.temDI) add(`525-${it.n}`, { ...regra('525', 'I08-110'), mensagem: `Item ${it.n}: CFOP de importação ${c} sem a Declaração de Importação (grupo DI).`, como_corrigir: 'Informe a DI/DUIMP do item (Documento de importação).', tela: 'documentoimportacao' });
        if (!['3201', '3202', '3211', '3503', '3553'].includes(c) && !it.temIPI) add(`597-${it.n}`, { ...regra('597', 'I08-120'), mensagem: `Item ${it.n}: CFOP de importação ${c} sem o grupo de IPI.`, como_corrigir: 'Informe o IPI do item (mesmo que com CST de não tributado).' });
        if (!['3201', '3202', '3211', '3503', '3553', '3949'].includes(c) && !it.temII) add(`599-${it.n}`, { ...regra('599', 'I08-130'), mensagem: `Item ${it.n}: CFOP de importação ${c} sem o grupo do Imposto de Importação (II).`, como_corrigir: 'Informe o grupo II do item (base, despesas aduaneiras, valor do II e IOF).' });
      }
      if (m.origem === 'xml' && mod === '55' && m.refs) {
        if (['5929', '6929'].includes(c) && !m.refs.total) add('701-cupom', { ...regra('701', 'I08-184'), mensagem: `CFOP ${c} (lançamento relativo a cupom fiscal) sem documento fiscal referenciado.`, como_corrigir: 'Referencie a NFC-e/cupom que originou a operação (grupo NFref).' });
        if (['5929', '6929'].includes(c) && m.refs.refECF) add('953', { ...regra('953', 'I08-186'), mensagem: `CFOP ${c} com ECF referenciado: a referência a ECF não é mais aceita.`, como_corrigir: 'Referencie a NFC-e (refNFe) em vez do cupom de ECF.' });
        if (['3503', '7501'].includes(c) && !m.refs.total) add('701-export', { ...regra('701', 'I08-190'), mensagem: `CFOP ${c} (exportação indireta) sem nota fiscal referenciada.`, como_corrigir: 'Referencie a nota de remessa com fim específico de exportação (grupo NFref).' });
      }
      if (m.origem === 'xml' && mod === '55') {
        const servico = ['1933', '2933', '5933', '6933'].includes(c);
        if (servico && !it.temISSQN) add(`374a-${it.n}`, { ...regra('374', 'I08-160'), mensagem: `Item ${it.n}: CFOP ${c} (serviço) sem o grupo de ISSQN.`, como_corrigir: 'Na nota conjugada, informe o grupo ISSQN no item de serviço.' });
        if (!servico && it.temISSQN) add(`374b-${it.n}`, { ...regra('374', 'I08-170'), mensagem: `Item ${it.n}: grupo de ISSQN informado com CFOP ${c}, que não é de serviço.`, como_corrigir: 'Itens com ISSQN usam CFOP 5933/6933 (ou 1933/2933 na entrada).' });
      }
    });
    return out;
  }

  // ---------------------------------------------------------------------------
  // Auditoria de cálculo
  // ---------------------------------------------------------------------------
  function gross(it) {
    return (it.vProd || 0) + (it.vFrete || 0) + (it.vSeg || 0) + (it.vOutro || 0) - (it.vDesc || 0);
  }
  const pct = (base, aliq) => round2(base * aliq / 100);

  // Alíquota interna geral do ICMS por UF (docs/data/uf.json), lida do RICMS
  // oficial. Sem a tabela, ou para UF fora dela, nada é conferido.
  let tabelaUf = null;
  function setTabelaUf(t) { tabelaUf = t && t.ufs ? t : null; }

  function checkCalculo(m) {
    const out = [];
    const audit = (f) => out.push(finding({ tela: 'nfe', ...f }));
    const finNFe = m.ide.finNFe;

    m.itens.forEach((it) => {
      const n = it.n;
      if (finNFe === '1' && has(it.qCom) && has(it.vUnCom) && has(it.vProd)) {
        const esperado = round2(it.qCom * it.vUnCom);
        if (differs(esperado, it.vProd)) {
          audit({ ...regra('629', 'I11-10'), item: n, campo: 'Valor do produto', mensagem: `Item ${n}: valor do produto ${brl(it.vProd)}, mas quantidade × valor unitário = ${brl(esperado)}.`, esperado, informado: it.vProd, como_corrigir: 'Recalcule o valor do item (quantidade comercial × valor unitário comercial). A SEFAZ tolera R$ 0,01 de diferença.' });
        }
      }
      const ic = it.icms;
      if (ic) {
        const cst = str(ic.cst);
        const tributado = ['00', '10', '20', '70', '90'].includes(cst);
        if (tributado && has(ic.vBC) && has(ic.pICMS) && has(ic.vICMS)) {
          const esperado = pct(ic.vBC, ic.pICMS);
          if (differs(esperado, ic.vICMS)) {
            audit({ severidade: 'conferir', item: n, campo: 'ICMS do item', fonte: 'Auditoria de cálculo (LC 87/1996, art. 13)', mensagem: `Item ${n}: ICMS de ${brl(ic.vICMS)}, mas base ${brl(ic.vBC)} × ${ic.pICMS}% = ${brl(esperado)}.`, esperado, informado: ic.vICMS, como_corrigir: 'Confira a alíquota e a base do item na parametrização (Tabela 2).' });
          }
        }
        // Operação interna, CST 00: a alíquota foge da geral da UF? Pode ser
        // produto com alíquota própria; por isso só "conferir".
        const ufInfo = tabelaUf && m.emit && m.emit.uf && tabelaUf.ufs[str(m.emit.uf).toUpperCase()];
        if (ufInfo && cst === '00' && m.ide.idDest === '1' && has(ic.pICMS) && Math.abs(ic.pICMS - ufInfo.aliquota_interna) > 0.001) {
          audit({ severidade: 'conferir', item: n, campo: 'Alíquota do ICMS', fonte: `${ufInfo.ato}`, mensagem: `Item ${n}: alíquota do ICMS de ${String(ic.pICMS).replace('.', ',')}% numa operação interna de ${str(m.emit.uf).toUpperCase()}, cuja alíquota geral é ${ufInfo.aliquota_interna}%.`, esperado: ufInfo.aliquota_interna, informado: ic.pICMS, como_corrigir: `Confira se o produto tem alíquota própria no regulamento de ${str(m.emit.uf).toUpperCase()} (cesta básica, combustíveis, energia, supérfluos). Se não tiver, use ${ufInfo.aliquota_interna}% na parametrização (Tabela 2).` });
        }
        // Na importação a base inclui II, IPI, PIS/COFINS, despesas aduaneiras e o
        // próprio ICMS: não dá para conferir só com os valores do item.
        const importacao = it.temDI || /^3/.test(onlyDigits(it.cfop));
        if (!importacao && ['00', '10', '20', '70'].includes(cst) && has(ic.vBC) && has(it.vProd)) {
          const red = ['20', '70'].includes(cst) && has(ic.pRedBC) ? ic.pRedBC : 0;
          const semIpi = round2(gross(it) * (1 - red / 100));
          const comIpi = round2((gross(it) + ((it.ipi && it.ipi.valor) || 0)) * (1 - red / 100));
          if (differs(semIpi, ic.vBC) && differs(comIpi, ic.vBC)) {
            const explic = red ? ` com redução de ${red}%` : '';
            audit({ severidade: 'conferir', item: n, campo: 'Base do ICMS', fonte: 'Auditoria de cálculo (LC 87/1996, art. 13)', mensagem: `Item ${n}: base do ICMS ${brl(ic.vBC)}, mas produto + frete + seguro + outras − desconto${explic} = ${brl(semIpi)}${(it.ipi && it.ipi.valor) ? ` (${brl(comIpi)} com IPI)` : ''}.`, esperado: semIpi, informado: ic.vBC, como_corrigir: 'Confira se frete, seguro, outras despesas e desconto do item entraram na base, e o percentual de redução.' });
          }
        }
        if (['10', '30', '70'].includes(cst) && has(ic.vBCST) && has(ic.pICMSST) && has(ic.vICMSST)) {
          if (has(ic.pMVAST) && has(it.vProd)) {
            const fator = (1 + ic.pMVAST / 100) * (1 - (ic.pRedBCST || 0) / 100);
            const a = round2(gross(it) * fator);
            const b = round2((gross(it) + ((it.ipi && it.ipi.valor) || 0)) * fator);
            if (differs(a, ic.vBCST, 0.02) && differs(b, ic.vBCST, 0.02)) {
              audit({ severidade: 'conferir', item: n, campo: 'Base do ICMS-ST', fonte: 'Auditoria de cálculo (LC 87/1996, art. 8º)', mensagem: `Item ${n}: base da ST ${brl(ic.vBCST)}, mas (valor da operação + IPI) × (1 + MVA ${ic.pMVAST}%) = ${brl(b)}.`, esperado: b, informado: ic.vBCST, como_corrigir: 'Confira a MVA (ou MVA ajustada, em operação interestadual) e se o IPI e o frete entraram na base da ST.' });
            }
          }
          const proprio = cst === '30' ? 0 : (ic.vICMS || 0);
          const esperado = round2(pct(ic.vBCST, ic.pICMSST) - proprio);
          if (differs(esperado, ic.vICMSST)) {
            audit({ severidade: 'conferir', item: n, campo: 'ICMS-ST do item', fonte: 'Auditoria de cálculo (LC 87/1996, art. 8º)', mensagem: `Item ${n}: ICMS-ST de ${brl(ic.vICMSST)}, mas base ST ${brl(ic.vBCST)} × ${ic.pICMSST}% − ICMS próprio ${brl(proprio)} = ${brl(esperado)}.`, esperado, informado: ic.vICMSST, como_corrigir: 'O ICMS-ST é o imposto sobre a base da ST menos o ICMS próprio da operação.' });
          }
        }
      }
      [['ipi', 'IPI', 'Decreto 7.212/2010 (RIPI)'], ['pis', 'PIS', 'Lei 10.637/2002'], ['cofins', 'COFINS', 'Lei 10.833/2003']].forEach(([k, nome, base]) => {
        const t = it[k];
        if (t && has(t.vBC) && has(t.aliq) && has(t.valor)) {
          const esperado = pct(t.vBC, t.aliq);
          if (differs(esperado, t.valor)) {
            audit({ severidade: 'conferir', item: n, campo: `${nome} do item`, fonte: `Auditoria de cálculo (${base})`, mensagem: `Item ${n}: ${nome} de ${brl(t.valor)}, mas base ${brl(t.vBC)} × ${t.aliq}% = ${brl(esperado)}.`, esperado, informado: t.valor, como_corrigir: `Confira a alíquota e a base do ${nome} na parametrização do produto.` });
          }
        }
      });
      const ib = it.ibscbs;
      if (ib && has(ib.vBC)) {
        [['pCBS', 'vCBS', 'CBS'], ['pIBSUF', 'vIBSUF', 'IBS estadual'], ['pIBSMun', 'vIBSMun', 'IBS municipal']].forEach(([p, v, nome]) => {
          const aliq = has(ib[`${p}Efet`]) ? ib[`${p}Efet`] : ib[p];
          if (has(aliq) && has(ib[v])) {
            const esperado = pct(ib.vBC, aliq);
            if (differs(esperado, ib[v])) {
              audit({ severidade: 'conferir', item: n, campo: `${nome} do item`, fonte: 'Auditoria de cálculo (LC 214/2025)', mensagem: `Item ${n}: ${nome} de ${brl(ib[v])}, mas base ${brl(ib.vBC)} × ${aliq}%${has(ib[`${p}Efet`]) ? ' (alíquota efetiva)' : ''} = ${brl(esperado)}.`, esperado, informado: ib[v], como_corrigir: 'Confira a alíquota do IBS/CBS e a classificação tributária (cClassTrib) do item.' });
            }
          }
        });
      }
    });

    // Totais
    const t = m.total;
    if (!t || !m.itens.length) return out;
    const itensTot = m.itens.filter((it) => it.indTot !== '0');
    const itensIcms = m.itens.filter((it) => it.temICMS !== false && !it.temISSQN);
    const soma = (list, get) => {
      let any = false;
      const s = list.reduce((acc, it) => { const v = get(it); if (has(v)) { any = true; return acc + v; } return acc; }, 0);
      return any ? round2(s) : undefined;
    };
    const totais = [
      ['vProd', '564', 'W07-10', 'Total dos produtos', soma(itensTot, (it) => it.vProd)],
      ['vBC', '531', 'W03-10', 'Total da base do ICMS', soma(m.itens, (it) => it.icms && it.icms.vBC)],
      ['vICMS', '532', 'W04-10', 'Total do ICMS', soma(m.itens, (it) => it.icms && it.icms.vICMS)],
      ['vBCST', '533', 'W05-10', 'Total da base do ICMS-ST', soma(m.itens, (it) => it.icms && it.icms.vBCST)],
      ['vST', '534', 'W06-10', 'Total do ICMS-ST', soma(m.itens, (it) => it.icms && it.icms.vICMSST)],
      ['vFrete', '535', 'W08-10', 'Total do frete', soma(m.itens, (it) => it.vFrete)],
      ['vSeg', '536', 'W09-10', 'Total do seguro', soma(m.itens, (it) => it.vSeg)],
      ['vDesc', '537', 'W10-10', 'Total do desconto', soma(m.itens, (it) => it.vDesc)],
      ['vIPI', '538', 'W12-10', 'Total do IPI', soma(m.itens, (it) => it.ipi && it.ipi.valor)],
      ['vII', '601', 'W11-10', 'Total do II', soma(m.itens, (it) => it.vII)],
      ['vPIS', '602', 'W13-10', 'Total do PIS', soma(itensIcms, (it) => it.pis && it.pis.valor)],
      ['vCOFINS', '603', 'W14-10', 'Total da COFINS', soma(itensIcms, (it) => it.cofins && it.cofins.valor)]
    ];
    totais.forEach(([k, cod, id, nome, esperado]) => {
      const informado = t[k];
      if (!has(informado)) return;
      const calc = has(esperado) ? esperado : 0;
      if (!has(esperado) && informado === 0) return;
      if (differs(calc, informado)) {
        audit({ ...regra(cod, id), campo: nome, mensagem: `${nome} da nota: ${brl(informado)}; a soma dos itens dá ${brl(calc)}.`, esperado: calc, informado, como_corrigir: 'Os totais da nota são a soma dos itens: recalcule os totais (ou deixe o emissor calcular).' });
      }
    });
    // Totais da reforma (grupo IBSCBSTot, NT 2025.002): soma dos itens.
    const tib = m.totalIbsCbs;
    if (tib) {
      const comIbs = m.itens.filter((it) => it.ibscbs);
      const sUF = soma(comIbs, (it) => it.ibscbs.vIBSUF);
      const sMun = soma(comIbs, (it) => it.ibscbs.vIBSMun);
      [
        ['vBC', 'Total da base do IBS/CBS', soma(comIbs, (it) => it.ibscbs.vBC)],
        ['vIBSUF', 'Total do IBS estadual', sUF],
        ['vIBSMun', 'Total do IBS municipal', sMun],
        ['vIBS', 'Total do IBS', has(sUF) || has(sMun) ? round2((sUF || 0) + (sMun || 0)) : undefined],
        ['vCBS', 'Total da CBS', soma(comIbs, (it) => it.ibscbs.vCBS)]
      ].forEach(([k, nome, esperado]) => {
        if (!has(tib[k]) || !has(esperado) || !differs(esperado, tib[k])) return;
        audit({ severidade: 'conferir', campo: nome, fonte: 'NT 2025.002, grupo IBSCBSTot (soma dos itens)', mensagem: `${nome} da nota: ${brl(tib[k])}; a soma dos itens dá ${brl(esperado)}.`, esperado, informado: tib[k], como_corrigir: 'Os totais do IBS e da CBS são a soma dos itens: recalcule os totais (ou deixe o emissor calcular).' });
      });
    }
    // W16-10 não se aplica à importação (exceção 2).
    const importacao = m.itens.some((it) => it.temDI || /^3/.test(onlyDigits(it.cfop)));
    if (!importacao && has(t.vNF) && has(t.vProd)) {
      const z = (v) => (has(v) ? v : 0);
      const fixo = z(t.vProd) - z(t.vDesc) + z(t.vFCPST) + z(t.vICMSMonoReten) + z(t.vFrete) + z(t.vSeg) + z(t.vOutro) + z(t.vIPI) + z(t.vIPIDevol) + z(t.vServ);
      const pisSt = soma(m.itens, (it) => it.vPISST);
      const cofSt = soma(m.itens, (it) => it.vCOFINSST);
      // Parcelas que a regra soma ou deixa de somar conforme o caso: desonerado
      // (exceção 3: só sai do total com indDeduzDeson = 1), ST (exceção 1:
      // faturamento direto de veículos), II (exceção 4: internação com nDPI) e
      // PIS/COFINS-ST (só com indSomaPISST/indSomaCOFINSST = 1).
      const opcionais = [
        -z(t.vICMSDeson),
        m.itens.some((it) => it.veiculoFatDireto) ? z(t.vST) : 0,
        m.itens.some((it) => it.temDPI) ? z(t.vII) : 0,
        z(pisSt),
        z(cofSt)
      ].filter((v) => v !== 0);
      const sempre = fixo + (m.itens.some((it) => it.veiculoFatDireto) ? 0 : z(t.vST)) + (m.itens.some((it) => it.temDPI) ? 0 : z(t.vII));
      const candidatos = [];
      for (let mask = 0; mask < (1 << opcionais.length); mask += 1) {
        candidatos.push(round2(opcionais.reduce((acc, v, i) => acc + ((mask >> i) & 1 ? v : 0), sempre)));
      }
      const esperado = round2(sempre + (t.vICMSDeson ? -t.vICMSDeson : 0));
      if (candidatos.every((c) => differs(c, t.vNF))) {
        audit({ ...regra('610', 'W16-10'), campo: 'Valor total da nota', mensagem: `Valor total ${brl(t.vNF)}; pela fórmula oficial (produtos − desconto − ICMS desonerado + ST + FCP-ST + ICMS monofásico retido + frete + seguro + outras + II + IPI + IPI devolvido + serviços) o total é ${brl(esperado)}.`, esperado, informado: t.vNF, como_corrigir: 'Confira desconto, frete, seguro, outras despesas e impostos somados ao total. PIS/COFINS-ST entram quando indSomaPISST/indSomaCOFINSST = 1; o ICMS desonerado só sai do total quando indDeduzDeson = 1.' });
      }
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Reforma tributária (IBS/CBS)
  // ---------------------------------------------------------------------------
  // Tabela oficial de cClassTrib e de CST (docs/data/cclasstrib.json), carregada
  // por quem usa o núcleo: a página busca o JSON; a api-v1 importa o arquivo.
  let TABELA = null;
  function setTabelaCClassTrib(data) {
    if (!data || !Array.isArray(data.cClassTrib)) { TABELA = null; return; }
    TABELA = {
      fonte: data.fonte,
      versao: data.versao,
      porCodigo: new Map(data.cClassTrib.map((c) => [c.cClassTrib, c])),
      cst: new Map((data.cst || []).map((c) => [c.cst, c])),
      lista: data.cClassTrib
    };
  }
  const tabela = () => TABELA;

  const anoEmissao = (m) => { const a = Number(str(m.ide.dhEmi).slice(0, 4)); return a >= 2000 ? a : null; };
  const dataEmissao = (m) => (/^\d{4}-\d{2}-\d{2}/.test(str(m.ide.dhEmi)) ? str(m.ide.dhEmi).slice(0, 10) : null);
  const MODELO_DOC = { 55: 'NFe', 65: 'NFCe' };

  function checkReforma(m) {
    const out = [];
    const mod = m.ide.mod || '55';
    const ano = anoEmissao(m);
    const dia = dataEmissao(m);
    const fin = m.ide.finNFe;
    const homolog = m.ide.tpAmb === '2';
    m.itens.forEach((it) => {
      const ib = it.ibscbs;
      if (!ib) return;
      const n = it.n;
      const add = (f) => out.push(finding({ tela: 'tabela2', item: n, ...f }));
      const cc = ib.cClassTrib && TABELA ? TABELA.porCodigo.get(str(ib.cClassTrib).padStart(6, '0')) : null;
      if (ib.cClassTrib && TABELA) {
        if (!cc) {
          add({ ...regra('1023', 'UB14-10'), campo: 'cClassTrib', mensagem: `Item ${n}: cClassTrib ${ib.cClassTrib} não existe na tabela oficial (${TABELA.versao}).`, como_corrigir: 'Escolha um código da tabela de Classificação Tributária do IBS e CBS (aba Reforma tributária da base normativa).' });
        } else {
          if (ib.cst && cc.cst !== str(ib.cst).padStart(3, '0')) {
            add({ ...regra('1024', 'UB14-20'), campo: 'cClassTrib', mensagem: `Item ${n}: cClassTrib ${cc.cClassTrib} pertence ao CST ${cc.cst}, mas o item usa CST ${ib.cst}.`, como_corrigir: `Use CST ${cc.cst} com esse cClassTrib, ou escolha um cClassTrib do CST ${ib.cst}.` });
          }
          const doc = MODELO_DOC[mod];
          if (doc && !cc.docs.includes(doc)) {
            add({ ...regra('1025', 'UB14-25'), campo: 'cClassTrib', mensagem: `Item ${n}: cClassTrib ${cc.cClassTrib} não pode ser usado em ${doc === 'NFe' ? 'NF-e' : 'NFC-e'} (indicador ind${doc} = 0 na tabela).`, como_corrigir: 'Escolha um cClassTrib permitido para este modelo de documento.' });
          }
          if (dia && ((cc.dIniVig && dia < cc.dIniVig) || (cc.dFimVig && dia > cc.dFimVig))) {
            add({ severidade: 'conferir', campo: 'cClassTrib', fonte: `Tabela de cClassTrib (${TABELA.versao})`, mensagem: `Item ${n}: na data de emissão (${dia.split('-').reverse().join('/')}) o cClassTrib ${cc.cClassTrib} está fora da vigência da tabela (${cc.dIniVig || '…'} a ${cc.dFimVig || '…'}).`, como_corrigir: 'Confira na tabela vigente qual código substitui este.' });
          }
        }
      }
      // Alíquotas de teste (LC 214/2025, arts. 343, 344 e 346)
      if (!ano || ['2', '4'].includes(fin)) return;
      const regular = cc && cc.tribRegular;
      const igual = (a, b) => has(a) && Math.abs(a - b) < 1e-6;
      const checa = (valor, permitidos, cod, id, nome, artigo) => {
        if (!has(valor)) return;
        const ok = regular ? igual(valor, 0) : permitidos.some((p) => igual(valor, p));
        if (!ok) {
          const esperado = regular ? '0% (cClassTrib com tributação regular)' : permitidos.map((p) => `${String(p).replace('.', ',')}%`).join(' ou ');
          add({ ...regra(cod, id), campo: nome, mensagem: `Item ${n}: ${nome} de ${String(valor).replace('.', ',')}% em nota de ${ano}; o esperado é ${esperado}.`, como_corrigir: `Ajuste a alíquota na parametrização do IBS/CBS (${artigo}).` });
        }
      };
      if (ano <= 2026) {
        if (has(ib.pCBS) && !igual(ib.pCBS, 0)) checa(ib.pCBS, [0.9], '1037', 'UB56-10', 'Alíquota da CBS', 'LC 214/2025, art. 346');
        checa(ib.pIBSUF, homolog && ano === 2026 ? [0.1, 0.05] : [0.1], '1026', 'UB18-10', 'Alíquota do IBS estadual', 'LC 214/2025, art. 343');
        checa(ib.pIBSMun, homolog && ano === 2026 ? [0, 0.05] : [0], '1036', 'UB37-10', 'Alíquota do IBS municipal', 'LC 214/2025, art. 343');
      } else if (ano <= 2028) {
        checa(ib.pIBSUF, [0.05], '1026', 'UB18-10', 'Alíquota do IBS estadual', 'LC 214/2025, art. 344');
        checa(ib.pIBSMun, [0.05], '1036', 'UB37-10', 'Alíquota do IBS municipal', 'LC 214/2025, art. 344');
      }
    });
    return out;
  }

  /** Busca na tabela de cClassTrib por código, CST ou texto. */
  function buscarCClassTrib(termo = '', { cst = '', doc = '' } = {}) {
    if (!TABELA) return [];
    const t = str(termo).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return TABELA.lista.filter((c) => {
      if (cst && c.cst !== cst) return false;
      if (doc && !c.docs.includes(doc)) return false;
      if (!t) return true;
      if (/^\d+$/.test(t)) return c.cClassTrib.startsWith(t) || c.cst.startsWith(t);
      const blob = `${c.nome || ''} ${c.descricao || ''} ${c.lc214 || ''}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      return t.split(/\s+/).every((w) => blob.includes(w));
    });
  }

  /**
   * Simulação da transição 2026–2033 sobre um mesmo valor V (sem cálculo "por
   * dentro"). Premissas editáveis: alíquotas de referência de CBS e IBS e as
   * alíquotas atuais de ICMS, ISS e PIS/COFINS.
   * Cronograma: EC 132/2023 (ADCT, arts. 125 a 133) e LC 214/2025 (arts. 343 a 346):
   *  2026 teste (CBS 0,9%, IBS 0,1%); 2027–2028 CBS cheia menos 0,1 p.p. e IBS 0,1%,
   *  sem PIS/COFINS; 2029–2032 ICMS/ISS a 90%, 80%, 70%, 60% e IBS a 10%–40%;
   *  2033 só IBS e CBS.
   */
  function simularTransicao(premissas = {}) {
    // Valores e alíquotas negativos não fazem sentido aqui: viram zero.
    const pos = (v, padrao) => Math.max(0, v === undefined ? padrao : (Number(v) || 0));
    const V = pos(premissas.valor, 1000);
    const icms = pos(premissas.icms, 18);
    const iss = pos(premissas.iss, 0);
    const pisCofins = pos(premissas.pisCofins, 9.25);
    const refCBS = pos(premissas.refCBS, 8.8);
    const refIBS = pos(premissas.refIBS, 17.7);
    const anos = [];
    for (let ano = 2026; ano <= 2033; ano += 1) {
      let fICMS = 1; let fIBS = 0; let pCBS; let pIBS; let pPisCofins = pisCofins; let nota = '';
      if (ano === 2026) { pCBS = 0.9; pIBS = 0.1; nota = 'Ano de teste: CBS e IBS destacados com alíquotas de teste, compensáveis com PIS/COFINS (LC 214/2025, arts. 343 e 346).'; }
      else if (ano <= 2028) { pCBS = Math.max(0, refCBS - 0.1); pIBS = 0.1; pPisCofins = 0; nota = 'PIS e COFINS extintos; CBS pela alíquota de referência menos 0,1 p.p.; IBS de 0,1% (LC 214/2025, art. 344).'; }
      else if (ano <= 2032) { fICMS = 1 - (ano - 2028) * 0.1; fIBS = (ano - 2028) * 0.1; pCBS = refCBS; pIBS = refIBS * fIBS; pPisCofins = 0; nota = `ICMS e ISS a ${Math.round(fICMS * 100)}% das alíquotas atuais; IBS a ${Math.round(fIBS * 100)}% da referência (ADCT, art. 128).`; }
      else { fICMS = 0; pCBS = refCBS; pIBS = refIBS; pPisCofins = 0; nota = 'ICMS e ISS extintos; IBS e CBS integrais.'; }
      const vICMS = round2(V * icms * fICMS / 100);
      const vISS = round2(V * iss * fICMS / 100);
      const vPC = round2(V * pPisCofins / 100);
      const vCBS = round2(V * pCBS / 100);
      const vIBS = round2(V * pIBS / 100);
      const atual = ano === 2026;
      anos.push({ ano, pCBS: round2(pCBS * 100) / 100, pIBS: round2(pIBS * 100) / 100, vICMS, vISS, vPisCofins: vPC, vCBS, vIBS,
        total: round2(vICMS + vISS + vPC + (atual ? 0 : vCBS + vIBS)), destaqueTeste: atual ? round2(vCBS + vIBS) : 0, nota });
    }
    return anos;
  }

  /** Executa todas as conferências sobre o modelo e devolve a lista de achados. */
  function audit(model) {
    if (!model) return [];
    return [...checkCadastro(model), ...checkOperacao(model), ...checkCalculo(model), ...checkReforma(model)];
  }

  // Regras oficiais que o núcleo sabe conferir, com a condição em que se aplicam.
  const cfops = (m) => m.itens.map((it) => onlyDigits(it.cfop)).filter((c) => c.length === 4);
  const anyCfop = (m, re) => cfops(m).some((c) => re.test(c));
  const isXml55 = (m) => m.origem === 'xml' && (m.ide.mod || '55') === '55';
  const tot = (k) => (m) => !!m.total && has(m.total[k]);
  const RULES = [
    ['207', 'C02-10', 'CNPJ do emitente: dígito verificador', (m) => !!m.emit.cnpj],
    ['209', 'C17-20', 'IE do emitente válida para a UF', (m) => !!m.emit.ie && validIe(m.emit.ie, m.emit.uf) !== null],
    ['208', 'E02-10', 'CNPJ do destinatário: dígito verificador', (m) => !!(m.dest && m.dest.cnpj)],
    ['237', 'E03-10', 'CPF do destinatário: dígito verificador', (m) => !!(m.dest && m.dest.cpf)],
    ['220', 'E02-20', 'Destinatário diferente do emitente', (m) => !!(m.dest && m.dest.cnpj && m.emit.cnpj)],
    ['210', 'E17-50', 'IE do destinatário válida para a UF', (m) => !!(m.dest && m.dest.ie && m.dest.indIEDest === '1' && validIe(m.dest.ie, m.dest.uf) !== null)],
    ['236', 'P12-10', 'Chave de acesso: dígito verificador', (m) => !!m.chave],
    ['502', 'A03-10', 'Chave de acesso coerente com os dados da nota', (m) => !!m.chave],
    ['696', 'E16a-40', 'Não contribuinte só em operação com consumidor final', (m) => !!(m.dest && m.dest.indIEDest && m.ide.tpNF && m.ide.idDest && m.ide.indFinal)],
    ['773', 'E12-40', 'Operação interna com UF do destinatário igual à do emitente', (m) => !!(m.ide.idDest && m.ide.indFinal && m.emit.uf && m.dest && m.dest.uf)],
    ['521', 'I08-70', 'Operação interna com contribuinte de outra UF', (m) => !!(m.ide.idDest && m.emit.uf && m.dest && m.dest.uf && m.dest.indIEDest)],
    ['518', 'I08-10', 'CFOP de entrada em nota de saída', (m) => !!m.ide.tpNF && cfops(m).length > 0],
    ['519', 'I08-20', 'CFOP de saída em nota de entrada', (m) => !!m.ide.tpNF && cfops(m).length > 0],
    ['731', 'I08-30', 'CFOP de exterior × tipo de operação', (m) => !!m.ide.idDest && cfops(m).length > 0],
    ['732', 'I08-40', 'CFOP interestadual × tipo de operação', (m) => !!m.ide.idDest && cfops(m).length > 0],
    ['733', 'I08-50', 'CFOP interno × tipo de operação', (m) => !!m.ide.idDest && cfops(m).length > 0],
    ['520', 'I08-60', 'CFOP de exterior com UF do destinatário EX', (m) => anyCfop(m, /^[37]/) && !!(m.dest && m.dest.uf)],
    ['523', 'I08-90', 'CFOP interestadual com UFs diferentes', (m) => anyCfop(m, /^[26]/) && !!(m.emit.uf && m.dest && m.dest.uf)],
    ['524', 'I08-100', 'CFOP de exterior com NCM completo', (m) => anyCfop(m, /^[37]/)],
    ['725', 'I08-150', 'CFOP aceito na NFC-e', (m) => m.ide.mod === '65' && cfops(m).length > 0],
    ['771', 'I08-94', 'Estrangeiro só em operação com exterior', (m) => m.ide.idDest === '2' && !!(m.dest && m.dest.idEstrangeiro)],
    ['374', 'I08-160', 'CFOP de serviço × grupo ISSQN', (m) => isXml55(m) && cfops(m).length > 0],
    ['525', 'I08-110', 'Importação com Declaração de Importação', (m) => isXml55(m) && anyCfop(m, /^3/)],
    ['597', 'I08-120', 'Importação com grupo de IPI', (m) => isXml55(m) && anyCfop(m, /^3/)],
    ['599', 'I08-130', 'Importação com grupo de II', (m) => isXml55(m) && anyCfop(m, /^3/)],
    ['701', 'I08-184', 'Lançamento de cupom com documento referenciado', (m) => isXml55(m) && anyCfop(m, /^[56]929$/)],
    ['953', 'I08-186', 'Lançamento de cupom sem ECF referenciado', (m) => isXml55(m) && anyCfop(m, /^[56]929$/)],
    ['701', 'I08-190', 'Exportação indireta com nota referenciada', (m) => isXml55(m) && anyCfop(m, /^(3503|7501)$/)],
    ['629', 'I11-10', 'Valor do item = quantidade × valor unitário', (m) => m.ide.finNFe === '1' && m.itens.some((it) => has(it.qCom) && has(it.vUnCom) && has(it.vProd))],
    ['564', 'W07-10', 'Total dos produtos = soma dos itens', tot('vProd')],
    ['531', 'W03-10', 'Total da base do ICMS = soma dos itens', tot('vBC')],
    ['532', 'W04-10', 'Total do ICMS = soma dos itens', tot('vICMS')],
    ['533', 'W05-10', 'Total da base da ST = soma dos itens', tot('vBCST')],
    ['534', 'W06-10', 'Total do ICMS-ST = soma dos itens', tot('vST')],
    ['535', 'W08-10', 'Total do frete = soma dos itens', tot('vFrete')],
    ['536', 'W09-10', 'Total do seguro = soma dos itens', tot('vSeg')],
    ['537', 'W10-10', 'Total do desconto = soma dos itens', tot('vDesc')],
    ['538', 'W12-10', 'Total do IPI = soma dos itens', tot('vIPI')],
    ['601', 'W11-10', 'Total do II = soma dos itens', tot('vII')],
    ['602', 'W13-10', 'Total do PIS = soma dos itens', tot('vPIS')],
    ['603', 'W14-10', 'Total da COFINS = soma dos itens', tot('vCOFINS')],
    ['610', 'W16-10', 'Valor total da nota pela fórmula oficial', (m) => tot('vNF')(m) && tot('vProd')(m)],
    ['1023', 'UB14-10', 'cClassTrib existe na tabela oficial', (m) => !!TABELA && m.itens.some((it) => it.ibscbs && it.ibscbs.cClassTrib)],
    ['1024', 'UB14-20', 'cClassTrib compatível com o CST', (m) => !!TABELA && m.itens.some((it) => it.ibscbs && it.ibscbs.cClassTrib && it.ibscbs.cst)],
    ['1025', 'UB14-25', 'cClassTrib permitido no modelo do documento', (m) => !!TABELA && m.itens.some((it) => it.ibscbs && it.ibscbs.cClassTrib)],
    ['1037', 'UB56-10', 'Alíquota da CBS do ano', (m) => (anoEmissao(m) || 9999) <= 2026 && m.itens.some((it) => it.ibscbs && has(it.ibscbs.pCBS))],
    ['1026', 'UB18-10', 'Alíquota do IBS estadual do ano', (m) => (anoEmissao(m) || 9999) <= 2028 && m.itens.some((it) => it.ibscbs && has(it.ibscbs.pIBSUF))],
    ['1036', 'UB37-10', 'Alíquota do IBS municipal do ano', (m) => (anoEmissao(m) || 9999) <= 2028 && m.itens.some((it) => it.ibscbs && has(it.ibscbs.pIBSMun))]
  ];

  /**
   * Achados e a lista das regras oficiais conferidas (aplicáveis a esta nota),
   * cada uma com status "ok" ou "erro".
   */
  function auditDetalhado(model) {
    const achados = audit(model);
    if (!model) return { achados, conferidas: [] };
    const comErro = new Set(achados.filter((f) => f.regra).map((f) => f.regra));
    const conferidas = RULES
      .filter(([, , , aplica]) => { try { return aplica(model); } catch (_) { return false; } })
      .map(([codigo, id, titulo]) => ({ codigo, regra: id, titulo, status: comErro.has(id) ? 'erro' : 'ok' }));
    // 374 tem duas regras (I08-160 e I08-170): mostra como erro se qualquer uma falhou
    conferidas.forEach((c) => { if (c.regra === 'I08-160' && comErro.has('I08-170')) c.status = 'erro'; });
    return { achados, conferidas };
  }

  // ---------------------------------------------------------------------------
  // Retornos da SEFAZ (lote, consulta, eventos)
  // ---------------------------------------------------------------------------
  // Códigos de sucesso e processamento (os demais, de 200 em diante, são rejeições
  // ou denegações e vão para o diagnóstico com a base normativa).
  const STATUS_SUCESSO = {
    100: 'Autorizado o uso da NF-e',
    101: 'Cancelamento homologado',
    102: 'Inutilização de número homologada',
    103: 'Lote recebido com sucesso',
    104: 'Lote processado',
    105: 'Lote em processamento: consulte o recibo mais tarde',
    106: 'Lote não localizado',
    107: 'Serviço em operação',
    110: 'Uso denegado',
    124: 'EPEC autorizado',
    128: 'Lote de evento processado',
    135: 'Evento registrado e vinculado à NF-e',
    136: 'Evento registrado, mas não vinculado à NF-e',
    150: 'Autorizado o uso da NF-e, autorização concedida fora de prazo',
    151: 'Cancelamento homologado fora de prazo',
    155: 'Cancelamento homologado fora de prazo'
  };
  const EVENTOS = {
    110110: 'Carta de Correção',
    110111: 'Cancelamento',
    110112: 'Cancelamento por substituição',
    110140: 'EPEC',
    210200: 'Confirmação da operação',
    210210: 'Ciência da operação',
    210220: 'Desconhecimento da operação',
    210240: 'Operação não realizada'
  };
  const RET_ROOTS = /<\s*(?:\w+:)?(retEnviNFe|retConsReciNFe|retConsSitNFe|retEvento|retEnvEvento|procEventoNFe|retInutNFe|procInutNFe|retConsStatServ)\b/;
  function looksLikeRetorno(text) {
    const t = String(text || '').trim();
    if (!t.startsWith('<') || /<\s*(?:\w+:)?infNFe\b/.test(t)) return false;
    return RET_ROOTS.test(t) || /<\s*(?:\w+:)?infProt\b/.test(t);
  }
  /** Lista os status de um retorno: o do lote/serviço e o de cada nota ou evento. */
  function parseRetorno(text) {
    const doc = parseXml(text);
    const raiz = doc.children[0];
    const itens = [];
    const push = (n, tipo) => {
      if (!n) return;
      const cStat = txt(n, 'cStat');
      if (!cStat) return;
      const tpEvento = txt(n, 'tpEvento');
      itens.push({
        tipo,
        cStat,
        xMotivo: txt(n, 'xMotivo'),
        chave: txt(n, 'chNFe'),
        nProt: txt(n, 'nProt'),
        dh: txt(n, 'dhRecbto') || txt(n, 'dhRegEvento'),
        tpEvento,
        evento: tpEvento ? (EVENTOS[tpEvento] || txt(n, 'xEvento') || `Evento ${tpEvento}`) : undefined,
        sucesso: Number(cStat) < 200 && Number(cStat) !== 110 && Number(cStat) !== 106,
        significado: STATUS_SUCESSO[Number(cStat)]
      });
    };
    if (!raiz) throw new Error('XML vazio');
    push(raiz, raiz.name);
    const walk = (n) => n.children.forEach((c) => {
      if (c.name === 'infProt') push(c, 'Nota');
      else if (c.name === 'infEvento' && txt(c, 'cStat')) push(c, 'Evento');
      else if (c.name === 'infInut') push(c, 'Inutilização');
      else walk(c);
    });
    walk(raiz);
    // o status do lote vem repetido quando o XML só tem um nível
    const vistos = new Set();
    return {
      raiz: raiz.name,
      itens: itens.filter((i) => { const k = `${i.tipo}|${i.cStat}|${i.chave || ''}|${i.tpEvento || ''}`; if (vistos.has(k)) return false; vistos.add(k); return true; })
    };
  }

  // ---------------------------------------------------------------------------
  // Nota já autorizada: prazos e o que dá para corrigir com CC-e
  // ---------------------------------------------------------------------------
  const HORA = 3600 * 1000;
  /**
   * Prazos a partir da autorização: cancelamento em 24 horas (regra P12-14,
   * rejeição 501, com exceções na legislação de cada UF) e CC-e em até 720 horas
   * (NT 2011.004, regra GA02).
   */
  function prazos(model, agora = new Date()) {
    if (!model || !['100', '150'].includes(str(model.cStat)) || !model.dhRecbto) return null;
    const aut = new Date(model.dhRecbto);
    if (Number.isNaN(aut.getTime())) return null;
    const canc = new Date(aut.getTime() + 24 * HORA);
    const cce = new Date(aut.getTime() + 720 * HORA);
    return {
      autorizadaEm: aut.toISOString(),
      cancelamento: { ate: canc.toISOString(), dentro: agora < canc, fonte: 'Rejeição 501 · regra P12-14 (24 horas; a UF pode prever prazo maior para cancelamento extemporâneo)' },
      cce: { ate: cce.toISOString(), dentro: agora < cce, fonte: 'NT 2011.004, regra GA02 (720 horas)' }
    };
  }
  const CCE_FONTE = 'Convênio s/nº de 1970, art. 7º, § 1º-A';
  /**
   * Diz se o erro de um achado pode ser corrigido com Carta de Correção.
   * Não pode: valores que determinam o imposto (base, alíquota, quantidade, valor),
   * dados que mudem o remetente ou o destinatário, e a data de emissão ou saída.
   */
  function cceInfo(f) {
    const cod = str(f && f.codigo);
    const campo = str(f && f.campo);
    if (['207', '208', '237', '220'].includes(cod)) return { pode: 'nao', motivo: 'muda a identificação do remetente ou do destinatário' };
    if (['236', '502'].includes(cod)) return { pode: 'nao', motivo: 'a chave de acesso não pode ser alterada' };
    if (/^(629|53[1-8]|564|60[1-3]|610)$/.test(cod) || /ICMS|IPI|PIS|COFINS|CBS|IBS|Base|Valor/.test(campo)) {
      return { pode: 'nao', motivo: 'altera base de cálculo, alíquota, quantidade ou valor' };
    }
    if (['209', '210'].includes(cod)) return { pode: 'sim', motivo: 'corrige dado cadastral sem trocar a empresa' };
    if (/^(518|519|52[0-5]|59[79]|69[56]|72[5]|73[1-3]|77[13]|374|701|953)$/.test(cod)) {
      return { pode: 'depende', motivo: 'pode, se a correção não mudar a base, a alíquota nem o valor do imposto' };
    }
    return { pode: 'depende', motivo: 'confira se a correção não mexe em valores do imposto' };
  }

  // ---------------------------------------------------------------------------
  // ZIP (lote): leitor mínimo com DecompressionStream (navegador e Node 18+)
  // ---------------------------------------------------------------------------
  /** Descomprime parando em `limite` bytes: o tamanho declarado no ZIP pode mentir. */
  async function inflateRaw(bytes, limite = Infinity) {
    const ds = new DecompressionStream('deflate-raw');
    const reader = new Blob([bytes]).stream().pipeThrough(ds).getReader();
    const partes = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limite) {
        await reader.cancel().catch(() => {});
        throw new Error('LIMITE');
      }
      partes.push(value);
    }
    const out = new Uint8Array(total);
    let o = 0;
    for (const pt of partes) { out.set(pt, o); o += pt.length; }
    return out;
  }
  /** Devolve [{ nome, bytes }] dos arquivos do ZIP (pastas ignoradas). */
  async function readZip(buffer, { maxArquivos = 1000, maxBytes = 200 * 1024 * 1024 } = {}) {
    const u8 = new Uint8Array(buffer);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i -= 1) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Arquivo ZIP inválido ou corrompido');
    const total = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    if (total > maxArquivos) throw new Error(`O ZIP tem ${total} arquivos; o limite é ${maxArquivos}`);
    const out = [];
    let soma = 0;
    const dec = new TextDecoder();
    for (let k = 0; k < total; k += 1) {
      if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) throw new Error('Diretório do ZIP corrompido');
      const metodo = dv.getUint16(p + 10, true);
      const flags = dv.getUint16(p + 8, true);
      const tamComp = dv.getUint32(p + 20, true);
      const tam = dv.getUint32(p + 24, true);
      const nLen = dv.getUint16(p + 28, true);
      const xLen = dv.getUint16(p + 30, true);
      const cLen = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const nome = dec.decode(u8.subarray(p + 46, p + 46 + nLen));
      p += 46 + nLen + xLen + cLen;
      if (nome.endsWith('/')) continue;
      if (flags & 1) throw new Error(`"${nome}" está protegido por senha`);
      if (tam === 0xFFFFFFFF || tamComp === 0xFFFFFFFF) throw new Error(`"${nome}" está num ZIP64, que não é suportado; gere o ZIP sem a opção ZIP64`);
      const excede = () => new Error(`O conteúdo do ZIP passa de ${Math.round(maxBytes / 1048576)} MB`);
      if (soma + tam > maxBytes) throw excede();
      if (local + 30 > u8.length) throw new Error('Arquivo ZIP inválido ou corrompido');
      const lnLen = dv.getUint16(local + 26, true);
      const lxLen = dv.getUint16(local + 28, true);
      const ini = local + 30 + lnLen + lxLen;
      if (ini + tamComp > u8.length) throw new Error(`"${nome}" está truncado no ZIP`);
      const dados = u8.subarray(ini, ini + tamComp);
      let bytes;
      if (metodo === 0) bytes = dados.slice();
      else if (metodo === 8) {
        try {
          bytes = await inflateRaw(dados, maxBytes - soma);
        } catch (e) {
          if (e && e.message === 'LIMITE') throw excede();
          throw new Error(`"${nome}" está corrompido no ZIP`);
        }
      } else throw new Error(`"${nome}" usa compressão não suportada (método ${metodo})`);
      soma += bytes.length;
      if (soma > maxBytes) throw excede();
      out.push({ nome, bytes });
    }
    return out;
  }

  /** Texto CSV (separador ;) para abrir no Excel em português. */
  function toCsv(linhas) {
    const esc = (v) => {
      let t = v === undefined || v === null ? '' : String(v);
      // Texto que começa com = + - @ vira fórmula no Excel (nome de arquivo do
      // ZIP, por exemplo). Prefixa com apóstrofo; números negativos ficam.
      if (/^[=+\-@\t\r]/.test(t) && !/^-?\d+(?:[.,]\d+)?$/.test(t)) t = `'${t}`;
      return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    return '\uFEFF' + linhas.map((l) => l.map(esc).join(';')).join('\r\n');
  }

  function isFocusNfe(o) {
    return !!(o && typeof o === 'object' && (Array.isArray(o.items) || Array.isArray(o.itens)) &&
      (o.natureza_operacao !== undefined || o.cnpj_emitente !== undefined || o.tipo_documento !== undefined || o.local_destino !== undefined));
  }

  return {
    TOL, num, round2, brl,
    validCpf, validCnpj, validChave, chaveDv, parseChave, validIe, UF_CODES,
    parseXml, looksLikeNFeXml, modelFromXml, modelFromFocus, modelToFocus, isFocusNfe,
    checkCadastro, checkOperacao, checkCalculo, audit, auditDetalhado, RULES, setTabelaUf,
    setTabelaCClassTrib, tabela, buscarCClassTrib, simularTransicao, checkReforma,
    looksLikeRetorno, parseRetorno, STATUS_SUCESSO, EVENTOS, prazos, cceInfo, readZip, toCsv
  };
});
