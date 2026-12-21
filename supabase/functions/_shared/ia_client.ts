import Anthropic from 'npm:@anthropic-ai/sdk@1.18.0';
import { SUPORTE_EXEMPLO } from './formato_suporte.ts';
import { IA_MODEL, IA_SCHEMA, IA_SYSTEM, lerRespostaIA, RespostaIA } from './ia_tributaria.ts';

export interface ResultadoIA<T = RespostaIA> {
  resposta: T | null;
  modelo: string | null;
  /** Por que não houve resposta (recusa, erro, saída inválida). */
  motivo?: string;
}

/**
 * Uma chamada ao Claude, sem ferramentas: lê o material e devolve JSON no
 * formato de IA_SCHEMA. Recusa de segurança passa para o modelo de reserva do
 * próprio servidor (fallbacks "default"). Qualquer falha devolve resposta
 * null, e o Perguntar segue com o resumo extrativo.
 */
export async function perguntarIA(apiKey: string, prompt: string): Promise<ResultadoIA> {
  const client = new Anthropic({ apiKey, timeout: 60_000, maxRetries: 1 });
  try {
    // deno-lint-ignore no-explicit-any
    const response: any = await client.beta.messages.create({
      model: IA_MODEL,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: IA_SYSTEM,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: IA_SCHEMA } },
      messages: [{ role: 'user', content: prompt }],
      // deno-lint-ignore no-explicit-any
    } as any);
    if (response.stop_reason === 'refusal') return { resposta: null, modelo: response.model, motivo: 'recusa' };
    if (response.stop_reason === 'max_tokens') return { resposta: null, modelo: response.model, motivo: 'resposta longa demais' };
    const texto = (response.content || []).filter((b: { type: string }) => b.type === 'text').map((b: { text: string }) => b.text).join('');
    const r = lerRespostaIA(texto);
    return r ? { resposta: r, modelo: response.model } : { resposta: null, modelo: response.model, motivo: 'saída inválida' };
  } catch (err) {
    console.error('ask/ia: falha na API do Claude:', err instanceof Error ? `${err.name}: ${err.message}` : String(err));
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      return { resposta: null, modelo: null, motivo: 'chave da API inválida' };
    }
    if (err instanceof Anthropic.RateLimitError) return { resposta: null, modelo: null, motivo: 'API sobrecarregada' };
    return { resposta: null, modelo: null, motivo: 'API indisponível' };
  }
}

/**
 * Provedor no formato da OpenAI (POST {base}/chat/completions): OpenRouter
 * (modelos ":free"), Google Gemini (endpoint compatível), Groq e outros.
 * Configuração: IA_API_URL, IA_API_KEY e IA_MODELO.
 *
 * Nem todo modelo gratuito aceita JSON Schema: se o pedido com schema voltar
 * 400, repete pedindo só "json_object" (o formato vai descrito no prompt).
 */
/** Formato pedido ao provedor compatível. O padrão é o do Perguntar. */
export interface FormatoIA<T> {
  system: string;
  nome: string;
  schema: unknown;
  /** Exemplo do JSON, escrito no prompt para quem não aceita schema. */
  exemplo: string;
  ler: (texto: string) => T | null;
}

const FORMATO_PERGUNTAR: FormatoIA<RespostaIA> = {
  system: IA_SYSTEM,
  nome: 'resposta_tributaria',
  schema: IA_SCHEMA,
  exemplo: `{"resposta": "...", "passos": ["..."], "campos": [1], "cobertura": "completa" | "parcial" | "sem_base", ${SUPORTE_EXEMPLO}}`,
  ler: lerRespostaIA,
};

export function perguntarIACompativel(baseUrl: string, apiKey: string, modelos: string, prompt: string): Promise<ResultadoIA> {
  return perguntarCompativelComFormato(baseUrl, apiKey, modelos, prompt, FORMATO_PERGUNTAR);
}

export async function perguntarCompativelComFormato<T>(
  baseUrl: string, apiKey: string, modelos: string, prompt: string, formato: FormatoIA<T>,
): Promise<ResultadoIA<T>> {
  // IA_MODELO pode ser uma lista separada por vírgula: se um modelo gratuito
  // estiver no limite (429), fora do ar ou não existir, tenta o próximo.
  const lista = modelos.split(/[,;\n]/).map((m) => m.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  let ultimo: ResultadoIA<T> = { resposta: null, modelo: null, motivo: 'nenhum modelo configurado' };
  const falhas: string[] = [];
  for (const modelo of lista) {
    ultimo = await perguntarUmModelo(baseUrl, apiKey, modelo, prompt, formato);
    if (ultimo.resposta || /chave da API inválida/.test(ultimo.motivo || '')) return ultimo;
    falhas.push(`${modelo}: ${ultimo.motivo}`);
  }
  // Com mais de um modelo, o motivo lista a falha de cada um.
  return falhas.length > 1 ? { ...ultimo, motivo: falhas.join(' | ') } : ultimo;
}

function tempoLimite(): number {
  const v = Number((globalThis as any).Deno?.env.get('IA_TIMEOUT_MS'));
  return Number.isFinite(v) && v >= 5_000 ? Math.min(v, 300_000) : 60_000;
}

async function perguntarUmModelo<T>(baseUrl: string, apiKey: string, modelo: string, prompt: string, fmt: FormatoIA<T>): Promise<ResultadoIA<T>> {
  // Valor colado com espaço, aspas, "Bearer " ou o caminho completo também vale.
  let base = baseUrl.trim().replace(/^["']|["']$/g, '').replace(/\/chat\/completions\/?$/, '').replace(/\/+$/, '');
  apiKey = (apiKey || '').trim().replace(/^["']|["']$/g, '').replace(/^Bearer\s+/i, '');
  if (!/^https?:\/\/[^\s,]+$/i.test(base)) {
    // IA_API_URL sem endereço (o nome do secret ou a lista de modelos colados
    // no lugar): chave do OpenRouter usa o endereço dele; outra chave, avisa.
    if (/^sk-or-/i.test(apiKey)) base = 'https://openrouter.ai/api/v1';
    else return { resposta: null, modelo, motivo: 'endereço do provedor inválido (IA_API_URL precisa começar com https://)' };
  }
  const url = `${base}/chat/completions`;
  modelo = modelo.trim().replace(/^["']|["']$/g, '');
  const formatoNoPrompt = `\n\nResponda só com um objeto JSON, sem texto antes ou depois, no formato:\n${fmt.exemplo}`;
  const pedido = (formato: unknown) => ({
    model: modelo,
    // Modelos que raciocinam gastam parte do limite antes de responder.
    max_tokens: 4000,
    temperature: 0.1,
    messages: [{ role: 'system', content: fmt.system }, { role: 'user', content: prompt + formatoNoPrompt }],
    response_format: formato,
    // OpenRouter: limita o raciocínio dos modelos que pensam antes de
    // responder, senão gastam todo o limite e devolvem a resposta vazia.
    ...(/openrouter\.ai/i.test(base) ? { reasoning: { effort: 'low' } } : {}),
  });
  const chamar = async (formato: unknown) => {
    const ctrl = new AbortController();
    // Ollama em servidor próprio (CPU) demora mais: IA_TIMEOUT_MS ajusta.
    const t = setTimeout(() => ctrl.abort(), tempoLimite());
    try {
      return await fetch(url, {
        method: 'POST',
        // Ollama local não pede chave: sem IA_API_KEY, vai sem Authorization.
        headers: {
          'content-type': 'application/json',
          'x-title': 'KMM Sys Revisor automatico',
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify(pedido(formato)),
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(t);
    }
  };
  try {
    let resp = await chamar({ type: 'json_schema', json_schema: { name: fmt.nome, strict: true, schema: fmt.schema } });
    if (resp.status === 400 || resp.status === 422) resp = await chamar({ type: 'json_object' });
    // O corpo é lido como texto: o OpenRouter pode mandar espaços ou linhas
    // ": OPENROUTER PROCESSING" antes do JSON, e às vezes devolve 200 com um
    // objeto "error" no lugar da resposta.
    const corpo = await resp.text();
    let j: any = null;
    try { j = JSON.parse(corpo.replace(/^(?:\s*:[^\n]*\n)+/, '').trim()); } catch { /* texto puro */ }
    const status = !resp.ok ? resp.status : j?.error ? Number(j.error.code) || 502 : 0;
    if (status) {
      // A mensagem do provedor diz o que corrigir ("User not found", "No
      // endpoints found", "Rate limit exceeded"); a chave nunca vem nela.
      const bruta = j?.error?.metadata?.raw;
      let msg = j?.error?.message || j?.message || corpo;
      if (typeof bruta === 'string' && bruta.trim()) msg = `${msg}: ${bruta}`;
      msg = String(msg).replace(/\s+/g, ' ').slice(0, 200);
      console.error(`ask/ia: provedor respondeu ${status}: ${msg}`);
      const tipo = status === 401 || status === 403 ? 'chave da API inválida'
        : status === 429 ? 'cota do provedor esgotada'
        : status === 404 ? 'modelo não encontrado' : 'API indisponível';
      return { resposta: null, modelo, motivo: `${tipo} (provedor ${status}: ${msg})` };
    }
    if (!j) return { resposta: null, modelo, motivo: `saída inválida (o provedor não devolveu JSON: ${corpo.replace(/\s+/g, ' ').slice(0, 120)})` };
    const conteudo = String(j?.choices?.[0]?.message?.content || '')
      .replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
    // Alguns modelos escrevem algo antes do JSON: pega o primeiro objeto.
    const ini = conteudo.indexOf('{');
    const fim = conteudo.lastIndexOf('}');
    const r = ini >= 0 && fim > ini ? fmt.ler(conteudo.slice(ini, fim + 1)) : null;
    const usado = String(j?.model || modelo);
    if (r) return { resposta: r, modelo: usado };
    const fim2 = j?.choices?.[0]?.finish_reason;
    const det = conteudo ? `começa com: ${conteudo.replace(/\s+/g, ' ').slice(0, 80)}` : 'resposta vazia';
    return { resposta: null, modelo: usado, motivo: `saída inválida (${fim2 ? `fim: ${fim2}; ` : ''}${det})` };
  } catch (err) {
    const det = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    console.error('ask/ia: falha no provedor:', det);
    return { resposta: null, modelo: modelo, motivo: `API indisponível (${det.replace(/\s+/g, ' ').slice(0, 160)})` };
  }
}
