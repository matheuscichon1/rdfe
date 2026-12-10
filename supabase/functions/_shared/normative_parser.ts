export type EsferaTipo = 'Nacional' | 'Estadual' | 'Municipal';

export const UF_CODES = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS',
  'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC',
  'SP', 'SE', 'TO',
] as const;

export function detectUfFromText(text: string): string {
  const upper = String(text || '').toUpperCase();
  for (const code of UF_CODES) {
    const re = new RegExp(
      `(?:RICMS|DOE|DODF|DOERJ|IOF|IOEPA|IOMAT|DIOF|DIO|SEFAZ|UF)[\\s\\-\\/]*${code}\\b`,
    );
    if (re.test(upper)) return code;
  }
  return '';
}

export function classifyNormativeMetadata(
  title: string,
  text: string,
  forcedEsfera?: string,
  forcedFonteTipo?: string,
): { esfera: EsferaTipo; fonteTipo: string; uf: string } {
  const combined = `${title} ${text}`.toLowerCase();
  const detectedUf = detectUfFromText(`${title} ${text}`);
  let esfera: EsferaTipo =
    forcedEsfera && forcedEsfera !== 'Auto'
      ? (forcedEsfera as EsferaTipo)
      : 'Nacional';
  let fonteTipo =
    forcedFonteTipo && forcedFonteTipo !== 'Auto'
      ? forcedFonteTipo
      : 'Legislações';

  if (!forcedEsfera || forcedEsfera === 'Auto') {
    if (
      combined.includes('municipal') ||
      combined.includes('prefeitura') ||
      combined.includes('dom ') ||
      combined.includes('doc-sp') ||
      combined.includes('issqn') ||
      combined.includes('lc 116') ||
      combined.includes('curitiba') ||
      combined.includes('carioca')
    ) {
      esfera = 'Municipal';
    } else if (
      detectedUf ||
      combined.includes('ricms') ||
      combined.includes('estadual') ||
      combined.includes('doe-') ||
      combined.includes('dodf') ||
      combined.includes('doerj') ||
      combined.includes('iof-mg') ||
      combined.includes('confaz') ||
      combined.includes('difal') ||
      combined.includes('cbenef')
    ) {
      esfera = 'Estadual';
    }
  }

  if (!forcedFonteTipo || forcedFonteTipo === 'Auto') {
    if (combined.includes('ricms') || combined.includes('regulamento do icms')) {
      fonteTipo = 'RICMS';
    } else if (
      combined.includes('diario oficial') ||
      combined.includes('diário oficial') ||
      combined.includes('dou') ||
      combined.includes('doe') ||
      combined.includes('dodf') ||
      combined.includes('dom')
    ) {
      fonteTipo = 'Diários Oficiais';
    } else if (
      combined.includes('nota tecnica') ||
      combined.includes('nota técnica') ||
      /\bnt\s*\d{4}/.test(combined)
    ) {
      fonteTipo = 'Notas Técnicas';
    } else if (combined.includes('moc') || combined.includes('manual')) {
      fonteTipo = 'MOCs';
    }
  }

  return { esfera, fonteTipo, uf: detectedUf };
}

export function computeConfidenceScore(params: {
  isNativeText: boolean;
  text: string;
  url: string;
}): number {
  let score = 0.35; // baseline
  if (params.isNativeText) score += 0.25;
  if (/\.gov\.br\b/i.test(params.url)) score += 0.20;
  if (
    /(?:art\.?\s*\d+|lei\s*(?:complementar)?\s*n?[º°]?\s*\d+|decreto\s*n?[º°]?\s*\d+|nota\s*t[ée]cnica\s*\d{4}|conv[êe]nio\s*icms|ajuste\s*sinief)/i
      .test(params.text)
  ) {
    score += 0.15;
  }
  if (params.text.trim().length > 200) score += 0.05;
  return Number(Math.min(1, Math.max(0, score)).toFixed(3));
}

export function detectRevocationLanguage(text: string): {
  revokes: boolean;
  referenceHint: string | null;
} {
  const match = text.match(
    /(?:fica\s+revogad[oa]|revoga(?:-se)?\s+(?:o|a|os|as)?\s*(?:art\.?|decreto|lei|nota\s*t[ée]cnica|portaria|conv[êe]nio)\s*[^\n.;]{3,80})/i,
  );
  if (!match) return { revokes: false, referenceHint: null };
  return { revokes: true, referenceHint: match[0].trim() };
}

export function buildSuggestionForField(
  screenKey: string,
  fieldLabel: string,
  uf: string,
  cleanTitle: string,
): string {
  const ufHint = uf ? ` para a UF ${uf}` : '';
  const routeMap: Record<string, string> = {
    tabela2: '/cvk/contabil/tabela2/ (Parametrizações NFe)',
    nfe: '/cvk/contabil/nfe/ (NF-e)',
    cliente: '/cvk/clientes/cliente/ (Cadastro de clientes)',
    sede: '/cvk/config/sede/ (Sede)',
    servico: '/cvk/stock/servico/ (Serviços)',
    nfsenacional: '/cvk/contabil/nfsenacional/ (NF-e Nacional)',
    cteos: '/cvk/contabil/cteos/ (CTe - OS)',
  };
  const targetRoute = routeMap[screenKey] || '/cvk/contabil/nfe/';
  return `Sugestão aprendida (${cleanTitle}): Acesse ${targetRoute} e ajuste o campo "${fieldLabel}"${ufHint} conforme a exigência publicada.`;
}

export interface DerivedNormativeRule {
  esfera: EsferaTipo;
  uf: string | null;
  fonte_tipo: string;
  fonte: string;
  documento: string;
  codigo_rejeicao: string;
  doc_type: string;
  screen_key: string;
  field_label: string;
  rule_desc: string;
  correction_suggestion: string;
  source_id: string;
  trecho_citado: string;
  confidence_score: number;
  status: 'pending_review';
}

export function extractNormativeRules(params: {
  sourceId: string;
  title: string;
  rawText: string;
  confidenceScore: number;
  forcedEsfera?: string;
  forcedFonteTipo?: string;
}): DerivedNormativeRule[] {
  const extracted: DerivedNormativeRule[] = [];
  const cleanTitle = (params.title || 'Norma / Legislação Importada').trim();
  const lines = String(params.rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const meta = classifyNormativeMetadata(
    cleanTitle,
    params.rawText,
    params.forcedEsfera,
    params.forcedFonteTipo,
  );
  const codeRegex =
    /(?:rejei[çc][ãa]o|erro|c[óo]digo|art\.?|decreto|lei|conv[êe]nio)\s*[:\-]?\s*([A-Z0-9\.\/\-]{2,14})/i;

  for (const line of lines) {
    const match = line.match(codeRegex);
    if (match || lines.length === 1) {
      const refCode = match ? match[1].toUpperCase() : 'Norma Vigente';
      const lower = line.toLowerCase();
      let docType = 'nfe';
      let screenKey = 'nfe';
      let fieldLabel = 'Natureza';

      if (
        lower.includes('cbenef') ||
        lower.includes('beneficio') ||
        lower.includes('benefício') ||
        lower.includes('desonera')
      ) {
        screenKey = 'tabela2';
        fieldLabel = 'Código de Benefício Fiscal';
      } else if (
        lower.includes('reducao') ||
        lower.includes('redução') ||
        lower.includes('base de calculo') ||
        lower.includes('base de cálculo')
      ) {
        screenKey = 'tabela2';
        fieldLabel = 'Redução BC (%)';
      } else if (
        lower.includes('cest') ||
        lower.includes('substituicao') ||
        lower.includes('substituição')
      ) {
        screenKey = 'tabela2';
        fieldLabel = 'Código CEST';
      } else if (lower.includes('cfop')) {
        screenKey = 'tabela2';
        fieldLabel = 'CFOP';
      } else if (lower.includes('ncm')) {
        screenKey = 'tabela2';
        fieldLabel = 'NCM';
      } else if (lower.includes('suframa')) {
        screenKey = 'cliente';
        fieldLabel = 'Insc. Suframa';
      } else if (
        lower.includes('ctribnac') ||
        lower.includes('tributação nacional') ||
        lower.includes('tributacao nacional')
      ) {
        docType = 'nfsenacional';
        screenKey = 'nfsenacional';
        fieldLabel = 'Código de tributação nacional do ISSQN.';
      } else if (
        lower.includes('ct-e') ||
        lower.includes('cte') ||
        lower.includes('aéreo') ||
        lower.includes('aereo')
      ) {
        docType = 'cteos';
        screenKey = 'cteos';
        fieldLabel = 'Tipo de Documento';
      }

      extracted.push({
        esfera: meta.esfera,
        uf: meta.uf || null,
        fonte_tipo: meta.fonteTipo,
        fonte: cleanTitle,
        documento: cleanTitle,
        codigo_rejeicao: refCode,
        doc_type: docType,
        screen_key: screenKey,
        field_label: fieldLabel,
        rule_desc: line,
        correction_suggestion: buildSuggestionForField(
          screenKey,
          fieldLabel,
          meta.uf,
          cleanTitle,
        ),
        source_id: params.sourceId,
        trecho_citado: line.slice(0, 600),
        confidence_score: params.confidenceScore,
        status: 'pending_review',
      });
    }
  }

  if (extracted.length === 0) {
    const excerpt = String(params.rawText || '').trim().slice(0, 400);
    extracted.push({
      esfera: meta.esfera,
      uf: meta.uf || null,
      fonte_tipo: meta.fonteTipo,
      fonte: cleanTitle,
      documento: cleanTitle,
      codigo_rejeicao: 'Norma Geral',
      doc_type: 'nfe',
      screen_key: 'nfe',
      field_label: 'Natureza',
      rule_desc: excerpt,
      correction_suggestion: buildSuggestionForField(
        'nfe',
        'Natureza',
        meta.uf,
        cleanTitle,
      ),
      source_id: params.sourceId,
      trecho_citado: excerpt,
      confidence_score: params.confidenceScore,
      status: 'pending_review',
    });
  }

  return extracted;
}
