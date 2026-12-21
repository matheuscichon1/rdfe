// Lógica pura do modo "Perguntar" (POST /v1/ask): sem rede, sem banco, para
// poder ser testada isoladamente.

/**
 * Códigos de rejeição citados no texto: número de 3-4 dígitos depois de
 * "Rejeição", "Rej.", "cStat", "Código" ou "Erro", ou no início da linha
 * ("1037 - Alíquota..."). Uma pergunta que é só o número também conta.
 * Números rotulados como CFOP/NCM/CEST nunca entram.
 */
export function extractRejectionCodes(text: string, max = 3): string[] {
  const src = String(text || '');
  const codes = new Set<string>();
  const labeled = /(?:rejei[çc][ãa]o|rej\.?|cstat|c[óo]digo(?:\s+de\s+rejei[çc][ãa]o)?|erro)\s*(?:n[º°o.]*\s*)?[:=#-]?\s*"?(\d{3,4})(?!\d)/gi;
  for (const m of src.matchAll(labeled)) codes.add(m[1]);
  const lead = src.trim().match(/^"?(\d{3,4})\s*[-:–]/);
  if (lead) codes.add(lead[1]);
  const alone = src.trim().match(/^(\d{3,4})\??$/);
  if (alone) codes.add(alone[1]);
  // NFS-e Nacional: códigos de erro "E1234" (Anexo VI).
  for (const m of src.matchAll(/\b[Ee](\d{4})\b/g)) codes.add(`E${m[1]}`);
  return Array.from(codes).slice(0, max);
}

export interface PassageRow {
  passage_id: number;
  source_id: string;
  pagina: number;
  trecho: string;
  texto: string;
  score: number;
  termos_encontrados: number;
  termos_total: number;
  titulo: string;
  codigo_documento: string | null;
  versao_documento: string | null;
  tipo_fonte: string | null;
  doc_types: string[] | null;
  data_publicacao: string | null;
  tem_arquivo: boolean;
}

/**
 * Corta trechos que casaram com poucos termos da pergunta ou que ficaram
 * muito abaixo do melhor resultado: a busca é OR, então um trecho que só
 * contém "nota" e "campo" entraria e viraria ruído.
 */
export function filterRelevantPassages(
  rows: PassageRow[], max = 6, codes: string[] = [], preferir?: (r: PassageRow) => boolean,
  opts: { semantico?: boolean } = {},
): PassageRow[] {
  if (!rows.length) return [];
  // Busca híbrida já reordenada (RRF + reranking): a ordem recebida é a
  // ordem de relevância, e trecho achado só pelo significado (sem nenhum
  // termo em comum) também vale.
  if (opts.semantico) {
    const codeResS = codes.map((c) => new RegExp(`(?<!\\d)${c}(?!\\d)`));
    const cita = (r: PassageRow) => codeResS.some((re) => re.test(r.texto || ''));
    return rows
      .map((r, k) => ({ r, k }))
      .sort((a, b) => Number(cita(b.r)) - Number(cita(a.r))
        || (preferir ? Number(preferir(b.r)) - Number(preferir(a.r)) : 0)
        || a.k - b.k)
      .map((x) => x.r)
      .slice(0, max);
  }
  const top = Math.max(...rows.map((r) => Number(r.score) || 0));
  // O trecho que cita o próprio código de rejeição é o que explica o erro:
  // sobe para o topo, à frente de trechos que só repetem as palavras.
  const codeRes = codes.map((c) => new RegExp(`(?<!\\d)${c}(?!\\d)`));
  const citesCode = (r: PassageRow) => codeRes.some((re) => re.test(r.texto || ''));
  return [...rows]
    .sort((a, b) => Number(citesCode(b)) - Number(citesCode(a))
      || (preferir ? Number(preferir(b)) - Number(preferir(a)) : 0)
      || (Number(b.score) || 0) - (Number(a.score) || 0))
    .filter((r) => {
      if (citesCode(r)) return true;
      const total = Math.max(1, Number(r.termos_total) || 1);
      const hits = Number(r.termos_encontrados) || 0;
      const coverageOk = total <= 2 ? hits >= 1 : hits >= Math.max(2, Math.ceil(total * 0.4));
      return coverageOk && (Number(r.score) || 0) >= top * 0.35;
    })
    .slice(0, max);
}

/** Como a resposta se apoia na base, para a interface dizer isso com franqueza. */
export function coverageLevel(
  codesWithRules: number,
  passages: number,
): 'regra_oficial' | 'trechos' | 'nada' {
  if (codesWithRules > 0) return 'regra_oficial';
  if (passages > 0) return 'trechos';
  return 'nada';
}

/** A pergunta é sobre a reforma tributária do consumo (IBS, CBS, IS, cClassTrib, RTC). */
export function ehReforma(texto: string): boolean {
  const t = texto || '';
  return /IBS|CBS|\bRTC\b/.test(t) || /\b(cClassTrib\w*|Imposto Seletivo|LC 214|reforma tribut[aá]ria)/i.test(t);
}

/** Fonte oficial da reforma: LCs 214/227, regulamentos e as NTs RTC. */
export function ehFonteReforma(r: Pick<PassageRow, 'titulo' | 'codigo_documento'> & { texto?: string }): boolean {
  const id = `${r.titulo || ''} ${r.codigo_documento || ''}`;
  if (/RTC|Reforma Tribut|LC 214|LC 227|Lei Complementar n[ºo°]? ?(214|227)|Decreto (n[ºo°]? ?)?(12\.955|13\.194)|CGIBS|Emenda Constitucional n[ºo°]? ?132|EC 132/i.test(id)) return true;
  return /IBS|CBS|cClassTrib/.test(r.texto || '') && /^NT /.test(r.codigo_documento || '');
}

/**
 * Regras da reforma que ainda não valem em produção: a NT marca
 * "Implementação Futura" ou uma data de implantação em produção adiante.
 */
export function avisoDeVigencia(texto: string, hoje = new Date()): string | null {
  const t = texto || '';
  const m = t.match(/Implanta[çc][ãa]o em produ[çc][ãa]o(?: em)?:?\s*(\d{2})\/(\d{2})\/(\d{4})/i);
  if (m) {
    const data = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
    if (data > hoje) return `Em produção só a partir de ${m[1]}/${m[2]}/${m[3]}: antes disso a SEFAZ não aplica esta regra.`;
  }
  if (/Implementa[çc][ãa]o Futura/i.test(t)) return 'A NT marca esta regra como implementação futura: hoje a SEFAZ ainda não a aplica.';
  return null;
}
