/* Dá nome ao que foi colado. O caminho do envio é decidido pelo chat
   (window.rotaDoTexto); isto só rotula. */
export type Deteccao = { tipo: 'rejeicao' | 'documento' | 'pergunta'; rotulo: string; modo: 'validar' | 'perguntar'; extra?: string };

export function classificar(t: string): Deteccao | null {
  const s = t.trim();
  if (!s) return null;
  if (/^</.test(s)) {
    if (/<(retEnviNFe|retConsReciNFe|retConsSitNFe|retEvento|retEnvEvento|retConsSitCTe|retConsReciCTe)\b/.test(s)) {
      return { tipo: 'rejeicao', rotulo: 'Retorno da SEFAZ (XML)', modo: 'validar' };
    }
    const doc = /<(?:\w+:)?(CTe|cteProc)\b/.test(s) ? 'CT-e'
      : /<(?:\w+:)?(MDFe|mdfeProc)\b/.test(s) ? 'MDF-e'
      : /<(?:\w+:)?(DPS|NFSe)\b/.test(s) ? 'NFS-e'
      : /<mod>65</.test(s) ? 'NFC-e' : 'NF-e';
    return { tipo: 'documento', rotulo: `XML de ${doc}`, modo: 'validar', extra: 'auditoria de cálculo incluída' };
  }
  if (/^[[{]/.test(s)) {
    const doc = /"(?:modelo|mod)"\s*:\s*"?65/.test(s) ? 'NFC-e'
      : /"(?:cte|CTe|modal)"/i.test(s) && !/"(?:ide|det)"/.test(s) ? 'CT-e'
      : /mdfe/i.test(s) ? 'MDF-e'
      : /"(?:codigo_tributacao_nacional|DPS|prestador|tomador)"/i.test(s) ? 'NFS-e' : 'NF-e';
    return { tipo: 'documento', rotulo: `JSON de ${doc}`, modo: 'validar' };
  }
  const codigos = (s.match(/\b(?:rejei[cç][aã]o|cstat|c[oó]digo)\s*[:#nº°.]*\s*(\d{3,4})\b/gi) || []).map((m) => m.match(/(\d{3,4})\b/)![1]);
  if (codigos.length) {
    return { tipo: 'rejeicao', rotulo: codigos.length === 1 ? `Rejeição ${codigos[0]}` : `Rejeições ${codigos.slice(0, 4).join(', ')}`, modo: 'validar' };
  }
  if (/\?\s*$/.test(s) || /^(como|qual|quais|quando|onde|quem|posso|pode|devo|o que|é obrigat|existe|preciso)\b/i.test(s)) {
    return { tipo: 'pergunta', rotulo: 'Pergunta', modo: 'perguntar' };
  }
  return null;
}
