import Anthropic from 'npm:@anthropic-ai/sdk@1.18.0';
import { IA_MODEL, IA_SCHEMA, IA_SYSTEM, lerRespostaIA, RespostaIA } from './ia_tributaria.ts';

export interface ResultadoIA {
  resposta: RespostaIA | null;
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
