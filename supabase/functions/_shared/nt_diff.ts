// Compara as regras de validação de duas versões de uma mesma Nota Técnica.

export interface RegraNt {
  doc_type: string;
  codigo_rejeicao: string | null;
  regra_validacao: string | null;
  mensagem_oficial: string | null;
  descricao_regra: string | null;
  aplicacao: string | null;
}

export interface FonteNt {
  id: string;
  codigo_documento: string | null;
  versao_documento: string | null;
  doc_types: string[] | null;
}

const CAMPOS: (keyof RegraNt)[] = ['mensagem_oficial', 'descricao_regra', 'aplicacao'];

/** "1.02b" → [1, 2, "b"]; compara número a número e depois o sufixo. */
export function compararVersao(a: string | null, b: string | null): number {
  const parse = (v: string | null) => {
    const m = /^(\d+)(?:\.(\d+))?([a-z]*)$/i.exec(String(v || '').trim());
    return m ? [Number(m[1]), Number(m[2] || 0), (m[3] || '').toLowerCase()] as const : [0, 0, ''] as const;
  };
  const [a1, a2, a3] = parse(a);
  const [b1, b2, b3] = parse(b);
  return a1 - b1 || a2 - b2 || a3.localeCompare(b3);
}

/**
 * Versão anterior: mesmo número de NT, ao menos um tipo de documento em comum
 * (os portais reusam o número: "NT 2026.001" do MDF-e não é a do CT-e) e
 * versão menor. Fica com a maior entre as menores.
 */
export function escolherAnterior(atual: FonteNt, candidatas: FonteNt[]): FonteNt | null {
  const docs = new Set(atual.doc_types || []);
  const menores = candidatas.filter((c) =>
    c.id !== atual.id &&
    c.codigo_documento === atual.codigo_documento &&
    (docs.size === 0 || (c.doc_types || []).some((d) => docs.has(d))) &&
    compararVersao(c.versao_documento, atual.versao_documento) < 0
  );
  menores.sort((x, y) => compararVersao(y.versao_documento, x.versao_documento));
  return menores[0] || null;
}

const chave = (r: RegraNt) => `${r.doc_type}|${r.codigo_rejeicao || ''}|${r.regra_validacao || ''}`;
const limpo = (s: string | null) => String(s || '').replace(/\s+/g, ' ').trim();

export interface Alteracao {
  antes: RegraNt;
  depois: RegraNt;
  campos: string[];
}

export function diffRegras(antigas: RegraNt[], novas: RegraNt[]) {
  // A mesma NT repete código + regra em linhas diferentes (um texto por campo
  // validado). Por isso: primeiro casa os textos idênticos; o que sobrar só
  // conta como "alterado" quando sobra exatamente uma regra de cada lado.
  const texto = (r: RegraNt) => CAMPOS.map((c) => limpo(r[c] as string | null)).join('\u0001');
  const agrupar = (lista: RegraNt[]) => {
    const m = new Map<string, RegraNt[]>();
    for (const r of lista) {
      const k = chave(r);
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(r);
    }
    return m;
  };
  const gA = agrupar(antigas);
  const gN = agrupar(novas);
  const incluidas: RegraNt[] = [];
  const removidas: RegraNt[] = [];
  const alteradas: Alteracao[] = [];
  let iguais = 0;
  for (const k of new Set([...gA.keys(), ...gN.keys()])) {
    const restA = [...(gA.get(k) || [])];
    const restN: RegraNt[] = [];
    for (const n of gN.get(k) || []) {
      const i = restA.findIndex((a) => texto(a) === texto(n));
      if (i >= 0) { restA.splice(i, 1); iguais++; } else restN.push(n);
    }
    if (restA.length === 1 && restN.length === 1) {
      const [a, n] = [restA[0], restN[0]];
      alteradas.push({ antes: a, depois: n, campos: CAMPOS.filter((c) => limpo(a[c] as string | null) !== limpo(n[c] as string | null)) as string[] });
    } else {
      incluidas.push(...restN);
      removidas.push(...restA);
    }
  }
  const ordem = (x: RegraNt, y: RegraNt) =>
    x.doc_type.localeCompare(y.doc_type) ||
    Number(x.codigo_rejeicao || 0) - Number(y.codigo_rejeicao || 0) ||
    String(x.regra_validacao || '').localeCompare(String(y.regra_validacao || ''));
  incluidas.sort(ordem);
  removidas.sort(ordem);
  alteradas.sort((x, y) => ordem(x.depois, y.depois));
  return { incluidas, removidas, alteradas, iguais };
}
