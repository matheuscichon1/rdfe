// Datas de implantação das regras de validação, lidas do texto oficial das NTs
// ("Implantação em Produção em 14/12/2026", "obrigatória em produção a partir de
// 05/10/2026", "Implementação em Homologação em 29/03/2027").

export interface Vigencia {
  ambiente: 'produção' | 'homologação';
  data: string; // AAAA-MM-DD
}

const RE = /(homologa[çc][ãa]o|produ[çc][ãa]o)([^.;]{0,60}?)(\d{2})\/(\d{2})\/(\d{4})((?:\s*(?:e|,)?\s*\d{2}\/\d{2}\/\d{4})*)/gi;

/**
 * Extrai os pares ambiente + data. Quando o texto traz duas datas seguidas
 * ("05/10/2026 14/12/2026", data adiada), vale a última.
 */
export function extractVigencias(texto: string): Vigencia[] {
  const out: Vigencia[] = [];
  const vistos = new Set<string>();
  for (const m of String(texto || '').matchAll(RE)) {
    const ambiente = /homolog/i.test(m[1]) ? 'homologação' : 'produção';
    const datas = [`${m[3]}/${m[4]}/${m[5]}`, ...((m[6] || '').match(/\d{2}\/\d{2}\/\d{4}/g) || [])];
    const [d, mo, a] = datas[datas.length - 1].split('/');
    const data = `${a}-${mo}-${d}`;
    if (Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > 31) continue;
    const k = `${ambiente}|${data}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    out.push({ ambiente, data });
  }
  return out;
}

export interface LinhaRegra {
  doc_type: string;
  codigo_rejeicao: string | null;
  regra_validacao: string | null;
  descricao_regra: string | null;
  nt: string | null;
  versao: string | null;
}

export interface EventoCalendario {
  data: string;
  ambiente: string;
  nt: string;
  versao: string | null;
  doc_types: string[];
  regras: { codigo: string | null; regra: string | null }[];
}

/**
 * Agrupa por data, ambiente e NT; ordena por data. Datas de anos anteriores ao
 * ano da própria NT ("NT 2025.002" → 2025) são descartadas: nesses casos a NT
 * só cita a implantação antiga de uma regra que ela repete.
 */
export function montarCalendario(linhas: LinhaRegra[]): EventoCalendario[] {
  const grupos = new Map<string, EventoCalendario>();
  for (const l of linhas) {
    const anoNt = Number((/(\d{4})\.\d{3}/.exec(l.nt || '') || [])[1]) || 0;
    for (const v of extractVigencias(l.descricao_regra || '')) {
      if (anoNt && Number(v.data.slice(0, 4)) < anoNt) continue;
      const nt = l.nt || 'NT não identificada';
      const k = `${v.data}|${v.ambiente}|${nt}`;
      let g = grupos.get(k);
      if (!g) {
        g = { data: v.data, ambiente: v.ambiente, nt, versao: l.versao, doc_types: [], regras: [] };
        grupos.set(k, g);
      }
      if (!g.doc_types.includes(l.doc_type)) g.doc_types.push(l.doc_type);
      if (!g.regras.some((r) => r.codigo === l.codigo_rejeicao && r.regra === l.regra_validacao)) {
        g.regras.push({ codigo: l.codigo_rejeicao, regra: l.regra_validacao });
      }
    }
  }
  return [...grupos.values()].sort((a, b) => a.data.localeCompare(b.data) || a.nt.localeCompare(b.nt));
}
