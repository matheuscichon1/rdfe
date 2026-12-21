// Formatação em pt-BR usada pelas telas.

export function dataBr(v: unknown): string {
  if (!v) return '–';
  const s = String(v);
  const d = new Date(s.length === 10 ? `${s}T12:00:00` : s);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString('pt-BR');
}

export function dataHoraCurta(v: unknown): string {
  if (!v) return '–';
  return new Date(String(v)).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** "agora", "há 5 min", "há 3 h" ou data e hora. */
export function quandoBr(v: unknown): string {
  if (!v) return '–';
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) return '–';
  const seg = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
  if (seg < 60) return 'agora';
  if (seg < 3600) return `há ${Math.round(seg / 60)} min`;
  if (seg < 86400) return `há ${Math.round(seg / 3600)} h`;
  return `${d.toLocaleDateString('pt-BR')} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
}

export const num = (v: unknown) => Number(v) || 0;
export const decimal = (v: unknown, casas = 1) => (v == null ? '–' : Number(v).toFixed(casas).replace('.', ','));
export const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '–');
export const milhar = (v: unknown) => Number(v).toLocaleString('pt-BR');
export const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

const DOCS: Record<string, string> = {
  NFE: 'NF-e', NFCE: 'NFC-e', CTE: 'CT-e', CTEOS: 'CT-e OS', MDFE: 'MDF-e', NFSE: 'NFS-e', BPE: 'BP-e',
};
export const docNome = (d: unknown) => {
  const k = String(d ?? '').toUpperCase();
  return DOCS[k] ?? k;
};
