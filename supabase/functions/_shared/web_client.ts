import Anthropic from 'npm:@anthropic-ai/sdk@1.18.0';
import { ContentBlockLike, parseWebResponse, WEB_MODEL, WEB_SYSTEM_PROMPT, WebAnswer } from './web_answer.ts';

export class WebAnswerError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/**
 * Pergunta ao Claude com a ferramenta de busca na web. Recusas passam para o
 * modelo de reserva do próprio servidor (fallbacks "default"); pausas de
 * turno longo (pause_turn) são retomadas até 3 vezes.
 */
export async function askClaudeWithWeb(apiKey: string, userPrompt: string): Promise<WebAnswer> {
  const client = new Anthropic({ apiKey, timeout: 120_000, maxRetries: 2 });
  // deno-lint-ignore no-explicit-any
  const messages: any[] = [{ role: 'user', content: userPrompt }];
  const collected: ContentBlockLike[] = [];
  let model = WEB_MODEL;

  try {
    for (let turn = 0; turn < 4; turn++) {
      const response = await client.beta.messages.create({
        model: WEB_MODEL,
        max_tokens: 8000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: WEB_SYSTEM_PROMPT,
        output_config: { effort: 'medium' },
        tools: [{
          type: 'web_search_20260318',
          name: 'web_search',
          max_uses: 5,
          user_location: { type: 'approximate', country: 'BR', timezone: 'America/Sao_Paulo' },
        }],
        messages,
      });
      model = response.model;
      collected.push(...(response.content as unknown as ContentBlockLike[]));

      if (response.stop_reason === 'refusal') {
        throw new WebAnswerError('A busca na web recusou esta pergunta. Reformule ou consulte a base normativa.', 422);
      }
      if (response.stop_reason === 'pause_turn') {
        messages.push({ role: 'assistant', content: response.content });
        continue;
      }
      break;
    }
  } catch (err) {
    if (err instanceof WebAnswerError) throw err;
    console.error('ask/web: falha na API do Claude:', err instanceof Error ? `${err.name}: ${err.message}` : String(err));
    if (err instanceof Anthropic.APIConnectionError) {
      throw new WebAnswerError('O servidor não conseguiu se conectar à busca na web. Tente de novo em instantes.', 504);
    }
    if (err instanceof Anthropic.RateLimitError) {
      throw new WebAnswerError('A busca na web está sobrecarregada agora. Tente de novo em um minuto.', 503);
    }
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      throw new WebAnswerError('A busca na web não está configurada no servidor (chave da API inválida).', 503);
    }
    if (err instanceof Anthropic.APIError) {
      throw new WebAnswerError(`A busca na web falhou (${err.status ?? 'sem status'}). Tente de novo.`, 502);
    }
    throw new WebAnswerError('A busca na web não respondeu. Tente de novo.', 504);
  }

  const answer = parseWebResponse(collected, model);
  if (!answer.texto) throw new WebAnswerError('A busca na web não trouxe resposta. Tente reformular.', 502);
  return answer;
}
