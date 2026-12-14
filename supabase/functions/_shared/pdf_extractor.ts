import pdfParse from 'npm:pdf-parse@1.1.1';

export interface PdfExtractionResult {
  text: string;
  isNativeText: boolean;
  pageCount: number;
}

/**
 * Extracts text from a PDF buffer on the server using pdf-parse.
 * If extracted text is empty/minimal, flags isNativeText=false so an external OCR
 * service (if configured via OCR_SERVICE_URL) can be invoked.
 */
export async function extractTextFromPdfBuffer(
  buffer: Uint8Array,
): Promise<PdfExtractionResult> {
  try {
    const parsed = await pdfParse(buffer);
    const cleanText = String(parsed.text || '')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .trim();

    if (cleanText.length >= 40) {
      return {
        text: cleanText,
        isNativeText: true,
        pageCount: parsed.numpages || 1,
      };
    }

    // Optional external OCR fallback for scanned PDFs
    const ocrUrl = Deno.env.get('OCR_SERVICE_URL');
    if (ocrUrl) {
      const ocrResp = await fetch(ocrUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/pdf' },
        body: buffer as BodyInit,
      });
      if (ocrResp.ok) {
        const ocrJson = await ocrResp.json();
        return {
          text: String(ocrJson.text || '').trim(),
          isNativeText: false,
          pageCount: parsed.numpages || 1,
        };
      }
    }

    return {
      text: cleanText,
      isNativeText: false,
      pageCount: parsed.numpages || 1,
    };
  } catch (err) {
    throw new Error(
      `PDF extraction failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function extractTextFromHtml(html: string): string {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data =
    typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const hashBuffer = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function computeLayoutFingerprint(html: string): Promise<string> {
  // Structural hash: extract tag skeleton (e.g., <div>, <table>, <form>)
  const tags = (html.match(/<\/?[a-zA-Z0-9]+/g) || []).slice(0, 500).join('|');
  return await sha256Hex(tags || html.slice(0, 2000));
}

const ENTIDADES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ordm: 'º', ordf: 'ª', deg: '°', sect: '§',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú',
  atilde: 'ã', otilde: 'õ', Atilde: 'Ã', Otilde: 'Õ', acirc: 'â', ecirc: 'ê', ocirc: 'ô', Acirc: 'Â', Ecirc: 'Ê', Ocirc: 'Ô',
  agrave: 'à', Agrave: 'À', ccedil: 'ç', Ccedil: 'Ç', uuml: 'ü', ndash: '–', mdash: '—', hellip: '…',
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', laquo: '«', raquo: '»', middot: '·', bull: '•',
};

/** Decodifica &amp;, &ccedil;, &#231; e &#xE7;. */
export function decodificarEntidades(t: string): string {
  return t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTIDADES[e] ?? m;
  });
}

/**
 * Texto de uma página HTML de legislação, uma linha por parágrafo, item de
 * lista ou linha de tabela. As quebras importam: a base parte o texto em
 * trechos pelas linhas (rebuild_source_passages), e uma página numa linha só
 * virava um trecho gigante que a busca não conseguia citar.
 */
export function extrairTextoDeHtmlComLinhas(html: string): string {
  let h = String(html || '');
  const corpo = h.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  if (corpo) h = corpo[1];
  h = h
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|nav|header|footer|form|iframe|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<strike\b[\s\S]*?<\/strike>/gi, ' ') // trechos revogados (Planalto)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div|li|ul|ol|tr|table|h[1-6]|blockquote|section|article|dd|dt|pre)\b[^>]*>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' \t ')
    .replace(/<[^>]+>/g, ' ');
  return decodificarEntidades(h)
    .split('\n')
    .map((l) => l.replace(/[ \t ]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** Decodifica o HTML no charset que o servidor ou a página declara (o Planalto usa windows-1252). */
export function decodificarHtml(bytes: Uint8Array, contentType: string): string {
  const doCabecalho = /charset=([\w-]+)/i.exec(contentType || '')?.[1];
  const inicio = new TextDecoder('latin1').decode(bytes.slice(0, 4096));
  const daPagina = /<meta[^>]+charset=["']?([\w-]+)/i.exec(inicio)?.[1];
  const tentar = (cs: string | undefined) => {
    if (!cs) return null;
    try { return new TextDecoder(cs.toLowerCase() === 'iso-8859-1' ? 'windows-1252' : cs).decode(bytes); } catch { return null; }
  };
  const t = tentar(doCabecalho) ?? tentar(daPagina) ?? new TextDecoder('utf-8').decode(bytes);
  // Declarou UTF-8 mas veio em Latin-1: muitos "�".
  if ((t.match(/�/g) || []).length > 20) return new TextDecoder('windows-1252').decode(bytes);
  return t;
}
