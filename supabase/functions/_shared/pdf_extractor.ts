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
