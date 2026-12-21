// Cliente do Ollama para as etapas auxiliares do RAG: embeddings, reescrita
// da pergunta, reranking e verificação da resposta.
//
// Configuração (secrets da função no Supabase, nunca no código):
//   OLLAMA_URL            endereço do Ollama (ou do proxy na frente dele)
//   OLLAMA_TOKEN          token que o proxy exige (Authorization: Bearer)
//   OLLAMA_EMBED_MODELO   padrão bge-m3 (1024 dimensões, igual à coluna)
//   OLLAMA_MODELO_AUX     modelo de chat das etapas auxiliares (padrão qwen2.5:7b-instruct)
//
// O Ollama não tem autenticação própria: fora de localhost ele precisa estar
// atrás de um proxy com token e HTTPS. Endereço http:// público é recusado,
// para o token não trafegar em claro. Toda falha devolve null e o chat segue
// com a busca por palavra.

export const EMBED_DIM = 1024;

export interface ConfigOllama {
  url: string;
  token: string | null;
  modeloEmbed: string;
  modeloAux: string;
}

function limpar(v: string | undefined | null): string {
  return String(v || '').trim().replace(/^["']|["']$/g, '');
}

export function lerConfigOllama(env: (k: string) => string | undefined = (k) => Deno.env.get(k)): ConfigOllama | null {
  let url = limpar(env('OLLAMA_URL')).replace(/\/+$/, '').replace(/\/api$/, '');
  if (!url) {
    // Sem OLLAMA_URL: reaproveita o provedor do chat (IA_API_URL) quando ele
    // é um Ollama (ollama.com ou porta 11434). As etapas auxiliares usam o
    // primeiro modelo de IA_MODELO, salvo OLLAMA_MODELO_AUX.
    const ia = limpar(env('IA_API_URL')).replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
    if (!/ollama|:11434/i.test(ia)) return null;
    const primeiro = limpar(env('IA_MODELO')).split(/[,;\n]/)[0]?.trim();
    return lerConfigOllama((k) => {
      if (k === 'OLLAMA_URL') return ia.replace(/\/v1$/, '');
      if (k === 'OLLAMA_TOKEN') return env('OLLAMA_TOKEN') || env('IA_API_KEY');
      if (k === 'OLLAMA_MODELO_AUX') return env('OLLAMA_MODELO_AUX') || primeiro;
      return env(k);
    });
  }
  if (!/^https?:\/\/[^\s]+$/i.test(url)) return null;
  const local = /^http:\/\/(localhost|127\.0\.0\.1|host\.docker\.internal|\[::1\])(:\d+)?$/i.test(url);
  if (/^http:\/\//i.test(url) && !local) {
    console.error('ollama: OLLAMA_URL precisa ser https:// fora de localhost; etapas do Ollama desligadas.');
    return null;
  }
  const token = limpar(env('OLLAMA_TOKEN')).replace(/^Bearer\s+/i, '') || null;
  return {
    url,
    token,
    modeloEmbed: limpar(env('OLLAMA_EMBED_MODELO')) || 'bge-m3',
    modeloAux: limpar(env('OLLAMA_MODELO_AUX')) || 'qwen2.5:7b-instruct',
  };
}

/** Tira o token de qualquer texto antes de ir para o log. */
export function semSegredo(texto: string, cfg: ConfigOllama | null): string {
  let t = String(texto);
  if (cfg?.token) t = t.split(cfg.token).join('***');
  return t.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***').slice(0, 200);
}

async function postar(cfg: ConfigOllama, caminho: string, corpo: unknown, timeoutMs: number): Promise<any | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (cfg.token) headers.authorization = `Bearer ${cfg.token}`;
    const resp = await fetch(`${cfg.url}${caminho}`, { method: 'POST', headers, body: JSON.stringify(corpo), signal: ctrl.signal });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      console.warn(`ollama: ${caminho} respondeu ${resp.status}: ${semSegredo(txt, cfg)}`);
      return null;
    }
    return await resp.json();
  } catch (err) {
    const det = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    console.warn(`ollama: ${caminho} falhou: ${semSegredo(det, cfg)}`);
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** Embeddings de vários textos numa chamada (/api/embed). null se falhar. */
export async function gerarEmbeddings(cfg: ConfigOllama, textos: string[], timeoutMs = 1500): Promise<number[][] | null> {
  if (!textos.length) return [];
  const j = await postar(cfg, '/api/embed', { model: cfg.modeloEmbed, input: textos.map((t) => t.slice(0, 4000)), truncate: true }, timeoutMs);
  const v = j?.embeddings;
  if (!Array.isArray(v) || v.length !== textos.length) return null;
  if (v.some((e: unknown) => !Array.isArray(e) || e.length !== EMBED_DIM)) {
    console.warn(`ollama: modelo ${cfg.modeloEmbed} não devolve ${EMBED_DIM} dimensões; busca vetorial desligada.`);
    return null;
  }
  return v as number[][];
}

/** Vetor no formato que o pgvector lê do texto. */
export function vetorParaTexto(v: number[]): string {
  return `[${v.map((x) => (Number.isFinite(x) ? Number(x.toFixed(6)) : 0)).join(',')}]`;
}

/** Chat com saída JSON (/api/chat, format: json). Devolve o objeto ou null. */
export async function chatJSON(cfg: ConfigOllama, system: string, user: string, timeoutMs: number, maxTokens = 400): Promise<any | null> {
  const j = await postar(cfg, '/api/chat', {
    model: cfg.modeloAux,
    stream: false,
    format: 'json',
    options: { temperature: 0, num_predict: maxTokens },
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
  }, timeoutMs);
  const conteudo = String(j?.message?.content || '');
  const ini = conteudo.indexOf('{');
  const fim = conteudo.lastIndexOf('}');
  if (ini < 0 || fim <= ini) return null;
  try { return JSON.parse(conteudo.slice(ini, fim + 1)); } catch { return null; }
}

/** Promise com prazo: estourou, devolve o valor padrão. */
export function comPrazo<T>(p: Promise<T>, ms: number, padrao: T): Promise<T> {
  return Promise.race([p.catch(() => padrao), new Promise<T>((r) => setTimeout(() => r(padrao), ms))]);
}
