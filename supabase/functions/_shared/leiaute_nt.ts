// Leiaute dos documentos fiscais: ID do campo na NT (ex.: UB56, X04) ↔ tag
// XML (vCBS, CNPJ). Serve para ligar cada regra de validação
// (rejection_code_catalog.regra_validacao = 'X04-90') ao campo exato do XML
// e, a partir da tag, ao campo da Focus e à tela/rota do CAVOK.
//
// Fontes:
//   * tabelas de leiaute dentro do texto das NTs ("X04 CNPJ CE X03 N 0-1 14 CNPJ do Transportador");
//   * a própria regra, quando cita "(id: X02, campo: modFrete)" ou "(tag: CNPJ/CPF, id:X04/X05)";
//   * NFS-e Nacional: planilha Anexo VI (abas de leiaute e de regras de negócio).

export interface CampoLeiaute {
  id_campo: string; // 'X04' (NFS-e: o caminho+tag, já que a planilha não usa ID)
  tag: string; // 'CNPJ'
  ele: string | null; // E, G, CE, CG, A, ID, Raiz
  pai: string | null; // 'X03' (NFS-e: caminho no XML)
  tipo: string | null;
  ocorrencia: string | null;
  tamanho: string | null;
  descricao: string | null;
}

const ID = '[A-Z]{1,3}\\d{1,3}[a-z]?';
const ID_RE = new RegExp(`^${ID}$`);
const ELE = '(?:Raiz|E|G|CE|CG|A|RC|ID|C)';
// Duas formas de linha de leiaute:
//   NT:  "X04 CNPJ CE X03 N 0-1 14 CNPJ do Transportador"
//   MOC: "25 B21 tpImp Formato de Impressão do DANFE E B01 N 1-1 1 0=Sem geração..."
const LAYOUT_ROW_RE = new RegExp(
  `^\\s*(?:#?\\d[\\w.]{0,7}\\s+)?(${ID})\\s+([A-Za-z][A-Za-z0-9_]{0,40})\\s+(?:(.{0,200}?)\\s+)?(${ELE})\\s+(${ID}(?:\\.\\d+)?|Raiz|-)\\s+(?:(N|C|D|DH|H|B64|-)\\s+)?(\\d\\s?-\\s?[\\dN]+|-)\\s*(\\S+)?\\s*(.*)$`,
);

const START_RE = new RegExp(`^\\s*(?:#?\\d[\\w.]{0,7}\\s+)?${ID}\\s+[A-Za-z][A-Za-z0-9_]{0,40}(\\s|$)`);

/** ID da regra de validação: 'UB56-10' → 'UB56'; 'ZX02-272' → 'ZX02'. */
export function idFromRegra(regra: string | null | undefined): string | null {
  const m = String(regra || '').match(new RegExp(`^(${ID})-\\d+`));
  return m ? m[1] : null;
}

/** Linhas de tabela de leiaute no texto extraído de uma NT. */
export function parseLayoutRows(text: string): CampoLeiaute[] {
  const out = new Map<string, CampoLeiaute>();
  // A descrição longa quebra a linha no PDF: junta a linha que começa com
  // "ID tag" com até 8 linhas seguintes que não começam outro campo.
  const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!START_RE.test(lines[i])) continue;
    let buf = lines[i];
    let m = buf.replace(/\s+/g, ' ').match(LAYOUT_ROW_RE);
    for (let j = i + 1; !m && j < Math.min(lines.length, i + 9) && !START_RE.test(lines[j]); j++) {
      buf += ' ' + lines[j];
      m = buf.replace(/\s+/g, ' ').match(LAYOUT_ROW_RE);
    }
    if (!m) continue;
    const [, id, tag, descAntes, ele, pai, tipo, ocor, tam, descDepois] = m;
    const desc = descAntes || descDepois;
    if (/^(Raiz|TAG|Campo|ID)$/.test(tag) && ele !== 'Raiz') continue; // cabeçalho da tabela
    out.set(id, {
      id_campo: id,
      tag,
      ele,
      pai: pai === '-' || pai === 'Raiz' ? null : pai.replace(/\.\d+$/, ''),
      tipo: tipo && tipo !== '-' ? tipo : null,
      ocorrencia: ocor && ocor !== '-' ? ocor.replace(/\s+/g, '') : null,
      tamanho: tam && /\d/.test(tam) ? tam : null,
      descricao: (desc || '').trim().slice(0, 500) || null,
    });
  }
  return [...out.values()];
}

/**
 * Pares ID ↔ tag citados no texto de uma regra:
 *   "(id: X02, campo: modFrete)", "(tag: CNPJ/CPF, id:X04/X05)", "tag:tpImp (id: B21)".
 */
export function parseIdTagPairs(text: string): Array<{ id_campo: string; tag: string }> {
  const out = new Map<string, string>();
  const t = String(text || '');
  // Trechos entre parênteses ou até 80 caracteres em volta de cada "id:".
  for (const m of t.matchAll(new RegExp(`id\\s*:\\s*(${ID}(?:\\s*/\\s*${ID})*)`, 'g'))) {
    const ids = m[1].split('/').map((s) => s.trim());
    const start = Math.max(0, (m.index || 0) - 60);
    const ctx = t.slice(start, (m.index || 0) + m[0].length + 60);
    const tm = ctx.match(/(?:campo|tag)\s*:\s*([A-Za-z][A-Za-z0-9_]*(?:\s*\/\s*[A-Za-z][A-Za-z0-9_]*)*)/);
    if (!tm) continue;
    const tags = tm[1].split('/').map((s) => s.trim());
    if (tags.length !== ids.length) continue;
    ids.forEach((id, i) => {
      if (ID_RE.test(id) && !ID_RE.test(tags[i])) out.set(id, tags[i]);
    });
  }
  return [...out.entries()].map(([id_campo, tag]) => ({ id_campo, tag }));
}

// ---------------------------------------------------------------------------
// NFS-e Nacional — planilha Anexo VI (linhas já lidas do xlsx como texto)
// ---------------------------------------------------------------------------
export interface RegraNfse {
  codigo_rejeicao: string; // 'E1260'
  caminho: string | null; // 'NFSe/infNFSe/'
  tag: string | null; // 'versao'
  descricao_regra: string;
  aplicacao: string | null;
  efeito: string | null; // 'Rej.' | 'Alerta'
  mensagem_oficial: string;
}

const norm = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

function findCol(header: string[][], re: RegExp): number {
  for (const row of header) {
    const i = row.findIndex((c) => re.test(norm(c)));
    if (i >= 0) return i;
  }
  return -1;
}

/** Abas "RN ..." do Anexo VI: regra de negócio, código de erro (E1234) e mensagem. */
export function parseNfseRegras(rows: string[][]): RegraNfse[] {
  const header = rows.slice(0, 6);
  const cCod = findCol(header, /^C[ÓO]D\.? ERRO$/i);
  const cMsg = findCol(header, /^MSG\.? ERRO$/i);
  if (cCod < 0 || cMsg < 0) return [];
  const cAplic = findCol(header, /^APLIC\.?$/i);
  const cEfeito = findCol(header, /^EFEITO$/i);
  const cCaminho = findCol(header, /^CAMINHO NO XML$/i);
  const cCampo = findCol(header, /^CAMPO$/i);
  const cRegra = findCol(header, /^REGRAS? DE NEG[ÓO]CIO/i);
  const out: RegraNfse[] = [];
  let caminho: string | null = null;
  let tag: string | null = null;
  for (const row of rows.slice(1)) {
    const cel = (i: number) => (i >= 0 ? norm(row[i]) : '');
    // Linhas de continuação deixam caminho/campo vazios: herdam da anterior.
    if (cel(cCampo) && cel(cCampo) !== '-') {
      tag = cel(cCampo);
      caminho = cel(cCaminho) && cel(cCaminho) !== '-' ? cel(cCaminho) : null;
    }
    const codigos = cel(cCod).match(/E\d{3,4}/g);
    if (!codigos) continue;
    const regra = cel(cRegra >= 0 ? cRegra : 1);
    for (const codigo of codigos) {
      out.push({
        codigo_rejeicao: codigo,
        caminho: cCaminho >= 0 ? caminho : null,
        tag: cCampo >= 0 && tag && /^[A-Za-z][A-Za-z0-9_]*$/.test(tag) ? tag : null,
        descricao_regra: regra.slice(0, 4000),
        aplicacao: cel(cAplic) || null,
        efeito: cel(cEfeito) || null,
        mensagem_oficial: cel(cMsg).slice(0, 1000),
      });
    }
  }
  return out;
}

/** Aba "LEIAUTE ..." do Anexo VI: caminho, campo (tag), ele, tipo, ocorrência, tamanho, descrição. */
export function parseNfseLeiaute(rows: string[][]): CampoLeiaute[] {
  const header = rows.slice(0, 4);
  const cCaminho = findCol(header, /^CAMINHO NO XML$/i);
  const cCampo = findCol(header, /^CAMPO$/i);
  if (cCaminho < 0 || cCampo < 0) return [];
  const cEle = findCol(header, /^ELE$/i);
  const cTipo = findCol(header, /^TIPO$/i);
  const cOcor = findCol(header, /^OCOR\.?$/i);
  const cTam = findCol(header, /^TAM\.?$/i);
  const cDesc = findCol(header, /^DESCRI[ÇC][ÃA]O$/i);
  const out = new Map<string, CampoLeiaute>();
  for (const row of rows.slice(1)) {
    const cel = (i: number) => (i >= 0 ? norm(row[i]) : '');
    const tag = cel(cCampo);
    const caminho = cel(cCaminho);
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(tag) || !caminho || caminho === '-') continue;
    const dash = (v: string) => (v && v !== '-' ? v : null);
    out.set(`${caminho}${tag}`, {
      id_campo: `${caminho}${tag}`,
      tag,
      ele: dash(cel(cEle)),
      pai: caminho,
      tipo: dash(cel(cTipo)),
      ocorrencia: dash(cel(cOcor)),
      tamanho: dash(cel(cTam)),
      descricao: dash(cel(cDesc))?.slice(0, 500) ?? null,
    });
  }
  return [...out.values()];
}
