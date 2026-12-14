// Leitor mínimo de .xlsx (zip + XML) só com a biblioteca padrão do Node:
// devolve, para cada aba, as linhas como arrays de texto. Suficiente para as
// planilhas oficiais (Anexo VI da NFS-e); fórmulas viram o valor calculado.
import { inflateRawSync } from 'node:zlib';

function unzip(buf: Uint8Array): Map<string, Uint8Array> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // Fim do diretório central: assinatura 0x06054b50 nos últimos 64 KB.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('xlsx inválido (zip sem diretório central)');
  const total = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const files = new Map<string, Uint8Array>();
  const dec = new TextDecoder();
  for (let n = 0; n < total; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('xlsx inválido (diretório central)');
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localOff = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    const lNameLen = dv.getUint16(localOff + 26, true);
    const lExtraLen = dv.getUint16(localOff + 28, true);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const data = buf.subarray(start, start + compSize);
    files.set(name, method === 8 ? new Uint8Array(inflateRawSync(data)) : data);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const xmlText = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, '&');

function colIndex(ref: string): number {
  const letters = ref.match(/^[A-Z]+/)![0];
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function readXlsx(buf: Uint8Array): Array<{ nome: string; linhas: string[][] }> {
  const files = unzip(buf);
  const dec = new TextDecoder('utf-8');
  const get = (n: string) => (files.has(n) ? dec.decode(files.get(n)!) : '');

  const shared: string[] = [];
  for (const si of get('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    shared.push([...si[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => xmlText(t[1])).join(''));
  }
  const rels = new Map<string, string>();
  for (const r of get('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)) {
    const id = r[0].match(/Id="([^"]+)"/)?.[1];
    const target = r[0].match(/Target="([^"]+)"/)?.[1];
    if (id && target) rels.set(id, target.replace(/^\/?(xl\/)?/, 'xl/'));
  }
  const out: Array<{ nome: string; linhas: string[][] }> = [];
  for (const s of get('xl/workbook.xml').matchAll(/<sheet\b[^>]*>/g)) {
    const nome = xmlText(s[0].match(/name="([^"]*)"/)?.[1] || '');
    const rid = s[0].match(/r:id="([^"]+)"/)?.[1] || '';
    const xml = get(rels.get(rid) || '');
    const linhas: string[][] = [];
    for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const linha: string[] = [];
      for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = c[1].match(/r="([A-Z]+)\d+"/)?.[1];
        if (!ref) continue;
        const tipo = c[1].match(/t="([^"]+)"/)?.[1];
        const body = c[2] || '';
        let v = '';
        if (tipo === 'inlineStr') v = [...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => xmlText(t[1])).join('');
        else {
          const raw = body.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? '';
          v = tipo === 's' ? shared[Number(raw)] ?? '' : xmlText(raw);
        }
        linha[colIndex(ref)] = v;
      }
      linhas.push(Array.from(linha, (x) => x ?? ''));
    }
    out.push({ nome, linhas });
  }
  return out;
}
