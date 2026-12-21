import type { Session } from '@supabase/supabase-js';
import { CONFIG } from './config';

const API_V1_BASE = `${CONFIG.supabaseUrl}/functions/v1/api-v1/v1`;

export class ErroApi extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function apiFetch<T = unknown>(sessao: Session | null, path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: CONFIG.supabaseAnonKey,
    ...((options.headers as Record<string, string>) ?? {}),
  };
  if (sessao?.access_token) headers.Authorization = `Bearer ${sessao.access_token}`;
  const resp = await fetch(`${API_V1_BASE}${path}`, { ...options, headers });
  let body: unknown = null;
  try { body = await resp.json(); } catch { /* resposta sem JSON */ }
  if (!resp.ok) {
    const msg = (body as { error?: string } | null)?.error || `HTTP ${resp.status}`;
    throw new ErroApi(msg, resp.status);
  }
  return body as T;
}

export function askApi(sessao: Session | null, pergunta: string, docType: string | null, extra: Record<string, unknown> = {}) {
  const payload: Record<string, unknown> = { pergunta: pergunta.slice(0, 2000), ...extra };
  if (docType) payload.doc_type = docType;
  return apiFetch<{ ia?: { resposta?: string }; ia_motivo?: string }>(sessao, '/ask', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
