/**
 * Parser de tabelas Markdown + padrões de texto da documentação Focus NFe.
 * Lida com dois formatos observados:
 *  1) Tabelas GFM: | Campo | O que é | Ocorrência | Regras |
 *  2) Blocos de referência de campo (campos.focusnfe.com.br):
 *     "# nome_campo" seguido de "Tag XML xxx" e descrição em texto corrido.
 */

export interface ParsedFieldEntry {
  focus_field_path: string;
  xml_tag_equivalente: string | null;
  descricao: string;
  obrigatorio: boolean;
  regras_relacionadas: string[];
  mapping_confidence: number;
}

export function parseFocusMarkdown(markdown: string): ParsedFieldEntry[] {
  const entries: ParsedFieldEntry[] = [];
  entries.push(...parseGfmTables(markdown));
  entries.push(...parseFieldReferenceBlocks(markdown));
  return dedupeEntries(entries);
}

function parseGfmTables(markdown: string): ParsedFieldEntry[] {
  const results: ParsedFieldEntry[] = [];
  const lines = markdown.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const header = lines[i].trim();
    if (!header.startsWith('|') || !/campo/i.test(header)) continue;

    const separator = (lines[i + 1] || '').trim();
    if (!/^\|[\s:-]+\|/.test(separator)) continue;

    const headerCols = splitRow(header);
    const colIndex = {
      campo: headerCols.findIndex((c) => /campo/i.test(c)),
      descricao: headerCols.findIndex((c) => /o que é|descri/i.test(c)),
      ocorrencia: headerCols.findIndex((c) => /ocorr/i.test(c)),
      regras: headerCols.findIndex((c) => /regra/i.test(c)),
    };
    if (colIndex.campo === -1) continue;

    let j = i + 2;
    while (j < lines.length && lines[j].trim().startsWith('|')) {
      const cols = splitRow(lines[j]);
      const campoRaw = cols[colIndex.campo] || '';
      if (campoRaw) {
        const descricao = colIndex.descricao >= 0 ? (cols[colIndex.descricao] || '') : '';
        const ocorrencia = colIndex.ocorrencia >= 0 ? (cols[colIndex.ocorrencia] || '') : '';
        const regrasRaw = colIndex.regras >= 0 ? (cols[colIndex.regras] || '') : '';

        const xmlTag = extractXmlTagFromText(campoRaw + ' ' + descricao);
        results.push({
          focus_field_path: normalizeFieldPath(campoRaw),
          xml_tag_equivalente: xmlTag,
          descricao: descricao.trim(),
          obrigatorio: /obrigat[óo]rio/i.test(ocorrencia),
          // regrasRaw is already scoped to the dedicated "Regras" column, so a
          // bare 3-4 digit value there is meaningful on its own (no need for
          // surrounding keywords, unlike free-text extraction below).
          regras_relacionadas: extractRuleCodesFromCodeColumn(regrasRaw),
          mapping_confidence: xmlTag ? 0.85 : 0.65,
        });
      }
      j++;
    }
    i = j - 1;
  }

  return results;
}

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function parseFieldReferenceBlocks(markdown: string): ParsedFieldEntry[] {
  const results: ParsedFieldEntry[] = [];
  const blocks = markdown.split(/\n(?=# )/);

  for (const block of blocks) {
    const headingMatch = block.match(/^#\s+(.+)/);
    if (!headingMatch) continue;
    const fieldName = headingMatch[1].trim();
    if (!/^[a-z0-9_]+$/i.test(fieldName.replace(/\s/g, '_'))) continue;

    const xmlTagMatch = block.match(/Tag XML\s+([A-Za-z0-9_]+)/);
    const obrigatorio = /obrigat[óo]rio/i.test(block);

    const descLine = block
      .split('\n')
      .slice(1)
      .find((l) => l.trim() && !/^Tag XML|^obrigat|^(String|Integer|Decimal|Coleção)/i.test(l.trim()));

    const xmlTag = xmlTagMatch ? xmlTagMatch[1] : null;
    results.push({
      focus_field_path: fieldName,
      xml_tag_equivalente: xmlTag,
      descricao: (descLine || '').trim(),
      obrigatorio,
      // The whole block is free-running prose (heading, type spec, description),
      // so a bare 3-4 digit number here is ambiguous with quantities, type
      // specs (e.g. "Decimal[13.2]"), years, etc. — require an explicit
      // keyword nearby (see extractRuleCodesFromFreeText).
      regras_relacionadas: extractRuleCodesFromFreeText(block),
      mapping_confidence: xmlTag ? 0.92 : 0.55,
    });
  }

  return results;
}

function normalizeFieldPath(raw: string): string {
  return raw.replace(/\\\//g, '/').replace(/[`*]/g, '').trim();
}

function extractXmlTagFromText(text: string): string | null {
  const match = text.match(/tag xml\s+([A-Za-z0-9_]+)/i);
  return match ? match[1] : null;
}

// Rejection/rule codes in this codebase are 3-4 digit SEFAZ codes (see
// sefaz_dilution.ts's `\d{3,4}` pattern), optionally suffixed with a
// descriptive tag (e.g. "204_CFOP_INVALIDO").
function extractRuleCodesFromCodeColumn(text: string): string[] {
  const matches = text.match(/\b\d{3,4}(_[A-Z0-9-]+)?\b/g);
  return matches ? [...new Set(matches)] : [];
}

// For free-running prose (entire field-reference blocks: heading, type spec,
// description), a bare 3-4 digit number is ambiguous with quantities, type
// specs (e.g. "Decimal[13.2]"), years, postal codes, etc. Only accept a bare
// number when it's clearly introduced as a code/rejection reference, or when
// it has the compound "<code>_<TAG>" shape that isn't used for anything else.
function extractRuleCodesFromFreeText(text: string): string[] {
  const codes = new Set<string>();
  const compoundRe = /\b\d{3,4}_[A-Z0-9-]+\b/g;
  let m: RegExpExecArray | null;
  while ((m = compoundRe.exec(text))) codes.add(m[0]);

  const keywordRe = /(?:rejei[çc][ãa]o|c[óo]digo|cstat|erro)\s*[:\-]?\s*(\d{3,4})\b/gi;
  while ((m = keywordRe.exec(text))) codes.add(m[1]);

  return [...codes];
}

function dedupeEntries(entries: ParsedFieldEntry[]): ParsedFieldEntry[] {
  const seen = new Map<string, ParsedFieldEntry>();
  for (const e of entries) {
    const key = e.focus_field_path.toLowerCase();
    const existing = seen.get(key);
    if (!existing || (!existing.xml_tag_equivalente && e.xml_tag_equivalente) || e.descricao.length > existing.descricao.length) {
      seen.set(key, e);
    }
  }
  return [...seen.values()];
}
