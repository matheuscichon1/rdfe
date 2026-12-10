export interface RawSefazError {
  codigo_rejeicao: string | null;
  mensagem_raw: string;
}

/**
 * Extracts SEFAZ rejection code & message from varied formats:
 * JSON (cStat/xMotivo, codigo/mensagem), free text ("Rejeição 778: ..."), etc.
 */
export function extractSefazRejection(rawInput: string): RawSefazError {
  const text = String(rawInput || '').trim();
  if (!text) return { codigo_rejeicao: null, mensagem_raw: '' };

  try {
    const parsed = JSON.parse(text);
    const code = parsed.cStat || parsed.codigo || parsed.codigo_rejeicao;
    const msg = parsed.xMotivo || parsed.mensagem || parsed.mensagem_sefaz || text;
    if (code) {
      return { codigo_rejeicao: String(code).trim(), mensagem_raw: String(msg).trim() };
    }
  } catch (_) {
    // Not JSON, continue with regex
  }

  const re = /(?:rejei[çc][ãa]o|cstat|c[óo]digo|erro)\s*[:\-]?\s*(\d{3,4})\s*[:\-–]?\s*(.*)/i;
  const m = text.match(re);
  if (m) {
    return {
      codigo_rejeicao: m[1],
      mensagem_raw: (m[2] || text).trim(),
    };
  }

  const leadingCode = text.match(/^(\d{3,4})\s*[:\-–]\s*(.+)/);
  if (leadingCode) {
    return {
      codigo_rejeicao: leadingCode[1],
      mensagem_raw: leadingCode[2].trim(),
    };
  }

  return { codigo_rejeicao: null, mensagem_raw: text };
}

/**
 * Resolves a dot/bracket path like "items[0].cfop" or "natureza_operacao" in a Focus JSON payload.
 */
export function getPayloadValueByPath(payload: unknown, path: string): unknown {
  if (!payload || typeof payload !== 'object' || !path) return undefined;
  const parts = path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let curr: any = payload;
  for (const part of parts) {
    if (curr === null || curr === undefined) return undefined;
    curr = curr[part];
  }
  return curr;
}
