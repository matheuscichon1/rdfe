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
export function filterRelevantPassages(rows: PassageRow[], max = 6, codes: string[] = []): PassageRow[] {
  if (!rows.length) return [];
  const top = Math.max(...rows.map((r) => Number(r.score) || 0));
  // O trecho que cita o próprio código de rejeição é o que explica o erro:
  // sobe para o topo, à frente de trechos que só repetem as palavras.
  const codeRes = codes.map((c) => new RegExp(`(?<!\\d)${c}(?!\\d)`));
  const citesCode = (r: PassageRow) => codeRes.some((re) => re.test(r.texto || ''));
  return [...rows]
    .sort((a, b) => Number(citesCode(b)) - Number(citesCode(a)) || (Number(b.score) || 0) - (Number(a.score) || 0))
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
